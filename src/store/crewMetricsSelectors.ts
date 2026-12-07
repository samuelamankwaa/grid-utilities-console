import { createSelector } from '@reduxjs/toolkit';
import type { WorkOrder } from '../types/schemas';
import {
  getWorkOrderCrew,
  selectDashboardActivity,
  selectLaborCalcContext,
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
  bookedDays: number;
  margin: number;
}

const newRow = (key: string, name: string): CrewMetrics => ({
  key, name, wos: 0, hours: 0, revenue: 0, expense: 0, bookedDays: 0, margin: 0,
});

export const selectCrewMetrics = createSelector(
  [
    selectDashboardActivity,
    selectLaborCalcContext,
    (state: RootState) => state.db.dailyExpenseRate,
  ],
  ({ workOrders, invoices, labor }, { woMap }, dailyExpenseRate) => {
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

    for (const order of workOrders) getForeman(order).wos += 1;

    for (const { invoice, date, workOrder } of invoices) {
      if (!workOrder) continue;
      const row = getForeman(workOrder);
      row.revenue += invoice.total;
      if (date) row.bookedDates.add(date);
    }

    for (const shift of labor) {
      getForeman(woMap.get(shift.work_order_number.trim())).hours += shift.shift_hours;
    }

    const generalForemen = new Map<string, CrewMetrics>();
    const foremanRows = Array.from(foremen.values(), ({ bookedDates, ...row }) => {
      row.bookedDays = bookedDates.size;
      row.expense = row.bookedDays * dailyExpenseRate;
      row.margin = row.revenue - row.expense;

      const general = generalForemen.get(row.gf) ?? newRow(row.gf, row.gf);
      general.wos += row.wos;
      general.hours += row.hours;
      general.revenue += row.revenue;
      general.expense += row.expense;
      general.bookedDays += row.bookedDays;
      general.margin = general.revenue - general.expense;
      generalForemen.set(row.gf, general);
      return row;
    });

    return { gfs: [...generalForemen.values()], foremen: foremanRows };
  }
);
