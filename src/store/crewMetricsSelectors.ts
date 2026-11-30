import { createSelector } from '@reduxjs/toolkit';
import { getInvoiceDate, getWorkOrderReportingDate } from '../utils/helpers';
import type { WorkOrder } from '../types/schemas';
import {
  getWorkOrderCrew,
  matchesReportDates,
  matchesWorkOrderScope,
  selectFilteredLaborEntries,
  selectLaborCalcContext,
  selectWorkOrders,
} from './selectors';
import type { RootState } from './store';

export interface CrewMetrics {
  key: string;
  name: string;
  gf?: string;
  wos: number;
  hours: number;
  revenue: number;
  expense: number;
  margin: number;
}

const newRow = (key: string, name: string): CrewMetrics => ({
  key, name, wos: 0, hours: 0, revenue: 0, expense: 0, margin: 0,
});

export const selectCrewMetrics = createSelector(
  [
    selectWorkOrders,
    (state: RootState) => state.db.invoices,
    selectFilteredLaborEntries,
    selectLaborCalcContext,
    (state: RootState) => state.db.dailyExpenseRate,
    (state: RootState) => state.filters,
  ],
  (workOrders, invoices, shifts, { woMap }, dailyExpenseRate, filters) => {
    const foremen = new Map<string, CrewMetrics & { gf: string; bookedDates: Set<string> }>();
    const getForeman = (workOrder?: WorkOrder) => {
      const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
      const key = JSON.stringify([generalForeman, foreman]);
      let row = foremen.get(key);
      if (!row) {
        row = { ...newRow(key, foreman), gf: generalForeman, bookedDates: new Set() };
        foremen.set(key, row);
      }
      return row;
    };

    const inScope = (order: WorkOrder, date: string | null) =>
      matchesWorkOrderScope(filters, order.work_order_number.trim(), order) && matchesReportDates(filters, date);

    for (const order of workOrders) {
      if (inScope(order, getWorkOrderReportingDate(order))) getForeman(order).wos += 1;
    }

    for (const invoice of invoices) {
      if (filters.status !== 'All statuses' && invoice.status !== filters.status) continue;
      const order = woMap.get(invoice.work_order_number?.trim() ?? '');
      const date = getInvoiceDate(invoice);
      if (!order || !inScope(order, date)) continue;

      const row = getForeman(order);
      row.revenue += invoice.total;
      if (date) row.bookedDates.add(date);
    }

    for (const shift of shifts) {
      getForeman(woMap.get(shift.work_order_number.trim())).hours += shift.shift_hours;
    }

    const generalForemen = new Map<string, CrewMetrics>();
    const foremanRows = Array.from(foremen.values(), ({ bookedDates, ...row }) => {
      row.expense = bookedDates.size * dailyExpenseRate;
      row.margin = row.revenue - row.expense;

      const general = generalForemen.get(row.gf) ?? newRow(row.gf, row.gf);
      general.wos += row.wos;
      general.hours += row.hours;
      general.revenue += row.revenue;
      general.expense += row.expense;
      general.margin = general.revenue - general.expense;
      generalForemen.set(row.gf, general);
      return row;
    });

    return { gfs: [...generalForemen.values()], foremen: foremanRows };
  }
);
