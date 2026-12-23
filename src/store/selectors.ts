import { createSelector } from '@reduxjs/toolkit';
import { RootState } from './store';
import { buildLaborCalcContext, computeLaborEntryCost, normalizeEmployeeDisplayName, normalizeEmployeeKey } from '../utils/laborCost';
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

const unassignedForeman = 'Unassigned Foreman';

const foremanAliases = new Map([
  ['tyler poldervart', 'Tyler Poldevart'],
  ['robert renteria', 'Robert "RJ" Renteria'],
]);

export const getForemanDisplayName = (name: string) =>
  foremanAliases.get(normalizeEmployeeKey(name)) ?? normalizeEmployeeDisplayName(name);

export const getForemanKey = (name: string) => normalizeEmployeeKey(getForemanDisplayName(name));

export const getWorkOrderCrew = (workOrder?: WorkOrder) => ({
  generalForeman: workOrder?.general_foreman || 'Unassigned GF',
  foreman: workOrder?.foreman || unassignedForeman,
});

export const matchesWorkOrderScope = (filters: FiltersState, workOrderNumber: string, workOrder?: WorkOrder, shiftForeman?: string) => {
  const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
  return (filters.generalForeman === 'All crews' || filters.generalForeman === generalForeman)
    && (filters.foreman.length === 0 || filters.foreman.includes(shiftForeman ?? foreman))
    && (filters.workOrderNumbers.length === 0 || filters.workOrderNumbers.includes(workOrderNumber))
    && (filters.area === 'All areas' || filters.area === workOrder?.area);
};

export const matchesReportDates = (filters: FiltersState, date: string | null) => {
  const { startDate, endDate } = filters;
  if (!startDate && !endDate) return true;
  return !!date && (!startDate || date >= startDate) && (!endDate || date <= endDate);
};

const getShiftDate = (entry: LaborEntry) => parseExcelDate(entry.shift_date) ?? parseExcelDate(entry.start_date);

export const selectShiftForemanAssignments = createSelector(
  [selectLaborEntries, selectLaborCalcContext],
  (entries, { woMap }) => {
    const missingCrewKeys = new Map<LaborEntry, string>();
    const candidates = new Map<string, string | null>();
    for (const entry of entries) {
      const number = entry.work_order_number.trim();
      const workOrder = woMap.get(number);
      if (!workOrder || !/^\d+$/.test(number) || getWorkOrderCrew(workOrder).foreman !== unassignedForeman) continue;
      const date = getShiftDate(entry);
      if (!date) continue;
      const key = JSON.stringify([number, date]);
      missingCrewKeys.set(entry, key);
      if (entry.source_position?.trim().toLowerCase() !== 'foreman') continue;

      const name = getForemanDisplayName(entry.employee_name);
      if (!name || name === 'Field Employee') continue;
      const candidate = candidates.get(key);
      if (candidate === undefined) candidates.set(key, name);
      else if (candidate !== null && getForemanKey(candidate) !== getForemanKey(name)) candidates.set(key, null);
    }

    const foremen = new Map<LaborEntry, string>();
    for (const [entry, key] of missingCrewKeys) {
      const foreman = candidates.get(key);
      if (foreman) foremen.set(entry, foreman);
    }
    return foremen;
  }
);

export const selectShiftCrew = createSelector(
  [selectLaborCalcContext, selectShiftForemanAssignments],
  ({ woMap }, assignments) => (entry: LaborEntry) => {
    const workOrder = woMap.get(entry.work_order_number.trim());
    const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
    return { workOrder, generalForeman, foreman: assignments.get(entry) ?? foreman };
  }
);

export const selectFilteredLaborEntries = createSelector(
  [selectLaborEntries, selectShiftCrew, (state: RootState) => state.filters],
  (entries, getShiftCrew, filters) => entries.filter((entry) => {
    const number = entry.work_order_number.trim();
    const { workOrder, foreman } = getShiftCrew(entry);
    if (!matchesWorkOrderScope(filters, number, workOrder, foreman)) return false;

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
    selectDashboardInvoices, selectWorkOrders, selectFilteredLaborEntries,
    (state: RootState) => state.filters, (state: RootState) => state.auth.currentUser?.role,
  ],
  (invoices, workOrders, labor, filters, role) => {
    const hasDateRange = !!(filters.startDate || filters.endDate);
    const useInvoiceDates = hasDateRange && role !== 'Employee';
    const invoicedOrders = new Set(invoices.map(({ number }) => number).filter(Boolean));

    return {
      invoices,
      workOrders: workOrders.filter((order) => {
        const number = order.work_order_number.trim();
        return matchesWorkOrderScope(filters, number, order)
          && (useInvoiceDates ? invoicedOrders.has(number) : !hasDateRange || matchesReportDates(filters, getWorkOrderReportingDate(order)));
      }),
      labor,
    };
  },
);

export const selectDashboardLabor = createSelector(
  [selectFilteredLaborEntries, selectLaborCalcContext],
  (labor, ctx) => labor.map((entry) => ({
    entry,
    cost: computeLaborEntryCost(entry, ctx).totalCost,
  })),
);

export const selectDashboardMarginByDate = createSelector(
  [selectDashboardInvoices, selectDashboardLabor],
  (invoices, labor) => {
    const days = new Map<string, { revenue: number; laborCost: number }>();
    const getDay = (date: string) => {
      const day = days.get(date) ?? { revenue: 0, laborCost: 0 };
      days.set(date, day);
      return day;
    };

    for (const { invoice, date } of invoices) {
      if (date) getDay(date).revenue += invoice.total;
    }

    for (const { entry, cost } of labor) {
      const date = getShiftDate(entry);
      if (date) getDay(date).laborCost += cost;
    }

    return [...days.keys()].sort().map((date) => {
      const { revenue, laborCost } = days.get(date)!;
      return { date, revenue, laborCost, margin: revenue - laborCost };
    });
  },
);
