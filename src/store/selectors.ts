import { createSelector } from '@reduxjs/toolkit';
import { RootState } from './store';
import { buildLaborCalcContext, computeLaborEntryCost } from '../utils/laborCost';
import { getWorkOrderReportingDate, parseExcelDate } from '../utils/helpers';
import type { LaborEntry, WorkOrder } from '../types/schemas';
import type { FiltersState } from './filtersSlice';

export const selectWorkOrders = (state: RootState) => state.db.workOrders;
export const selectLaborEntries = (state: RootState) => state.db.laborEntries;
export const selectLaborRateCategories = (state: RootState) => state.db.laborRateCategories;
export const selectEmployeePositions = (state: RootState) => state.db.employeePositions;

/**
 * Memoized calculation context (work order lookup, crew rosters, rate card, employee
 * position overrides). Rebuilt only when one of those inputs changes, so saving an
 * override produces a new context and every consumer re-prices its entries.
 */
export const selectLaborCalcContext = createSelector(
  [selectWorkOrders, selectLaborRateCategories, selectEmployeePositions],
  buildLaborCalcContext
);

export const getWorkOrderCrew = (workOrder?: WorkOrder) => ({
  generalForeman: workOrder?.general_foreman || 'Unassigned GF',
  foreman: workOrder?.foreman || 'Unassigned Foreman',
});

export const matchesWorkOrderScope = (filters: FiltersState, workOrderNumber: string, workOrder?: WorkOrder) => {
  const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
  return (filters.generalForeman === 'All crews' || filters.generalForeman === generalForeman)
    && (filters.foreman.length === 0 || filters.foreman.includes(foreman))
    && (filters.workOrderNumbers.length === 0 || filters.workOrderNumbers.includes(workOrderNumber))
    && (filters.area === 'All areas' || filters.area === workOrder?.area);
};

export const matchesReportDates = (filters: FiltersState, date: string | null) => {
  const { startDate, endDate } = filters;
  if (!startDate && !endDate) return true;
  return !!date && (!startDate || date >= startDate) && (!endDate || date <= endDate);
};

const getShiftDate = (entry: LaborEntry) => parseExcelDate(entry.shift_date) ?? parseExcelDate(entry.start_date);

export const selectFilteredLaborEntries = createSelector(
  [selectLaborEntries, selectLaborCalcContext, (state: RootState) => state.filters],
  (entries, { woMap }, filters) => entries.filter((entry) => {
    const number = entry.work_order_number.trim();
    if (!matchesWorkOrderScope(filters, number, woMap.get(number))) return false;

    return matchesReportDates(filters, getShiftDate(entry));
  })
);

export const selectDashboardInvoices = createSelector(
  [(state: RootState) => state.db.invoices, selectLaborCalcContext, (state: RootState) => state.filters],
  (invoices, { woMap }, filters) => invoices.flatMap((invoice) => {
    if (filters.status !== 'All statuses' && invoice.status !== filters.status) return [];
    const number = invoice.work_order_number?.trim() ?? '';
    const date = parseExcelDate(invoice.created_date);
    const workOrder = woMap.get(number);
    return matchesReportDates(filters, date) && matchesWorkOrderScope(filters, number, workOrder)
      ? [{ invoice, date, workOrder, number }]
      : [];
  })
);

export const selectDashboardActivity = createSelector(
  [
    selectDashboardInvoices, selectWorkOrders, selectLaborEntries, selectLaborCalcContext,
    (state: RootState) => state.filters, (state: RootState) => state.auth.currentUser?.role,
  ],
  (invoices, workOrders, labor, { woMap }, filters, role) => {
    const hasDateRange = !!(filters.startDate || filters.endDate);
    const useInvoiceDates = hasDateRange && role !== 'Employee';
    const invoicedOrders = new Set(invoices.map(({ number }) => number).filter(Boolean));

    const inScope = (number: string, order: WorkOrder | undefined, activityDate: () => string | null) =>
      matchesWorkOrderScope(filters, number, order)
      && (useInvoiceDates ? invoicedOrders.has(number) : !hasDateRange || matchesReportDates(filters, activityDate()));

    return {
      invoices,
      workOrders: workOrders.filter((order) =>
        inScope(order.work_order_number.trim(), order, () => getWorkOrderReportingDate(order))),
      labor: labor.filter((entry) => {
        const number = entry.work_order_number.trim();
        return inScope(number, woMap.get(number), () => getShiftDate(entry));
      }),
    };
  },
);

export const selectDashboardLabor = createSelector(
  [selectDashboardActivity, selectLaborCalcContext],
  ({ labor }, ctx) => labor.map((entry) => ({
    entry,
    cost: computeLaborEntryCost(entry, ctx).totalCost,
  })),
);

export const selectDashboardMarginByDate = createSelector(
  [selectDashboardInvoices, selectDashboardLabor],
  (invoices, labor) => {
    const days = new Map<string, { revenue: number; laborCost: number }>();
    const firstInvoiceDates = new Map<string, string>();
    const getDay = (date: string) => {
      const day = days.get(date) ?? { revenue: 0, laborCost: 0 };
      days.set(date, day);
      return day;
    };

    for (const { invoice, date, number } of invoices) {
      if (!date) continue;
      getDay(date).revenue += invoice.total;
      if (!number) continue;
      const firstDate = firstInvoiceDates.get(number);
      if (!firstDate || date < firstDate) firstInvoiceDates.set(number, date);
    }

    // Charge each shift once when the work order has several matching invoices.
    for (const { entry, cost } of labor) {
      const date = firstInvoiceDates.get(entry.work_order_number.trim()) ?? getShiftDate(entry);
      if (date) getDay(date).laborCost += cost;
    }

    return [...days.keys()].sort().map((date) => {
      const { revenue, laborCost } = days.get(date)!;
      return { date, revenue, laborCost, margin: revenue - laborCost };
    });
  },
);
