import { createSelector } from '@reduxjs/toolkit';
import type { WorkOrder } from '../types/schemas';
import { normalizeEmployeeKey } from '../utils/laborCost';
import {
  getWorkOrderCrew,
  selectDashboardActivity,
  selectDashboardLabor,
  selectLaborCalcContext,
  selectWorkOrders,
} from './selectors';

export interface CrewMetrics {
  key: string;
  name: string;
  gf?: string;
  wos: number;
  hours: number;
  shifts: number;
  revenue: number;
  expense: number;
  margin: number;
}

const newRow = (key: string, name: string): CrewMetrics => ({
  key, name, wos: 0, hours: 0, shifts: 0, revenue: 0, expense: 0, margin: 0,
});

export const selectCrewMetrics = createSelector(
  [
    selectDashboardActivity,
    selectLaborCalcContext,
    selectDashboardLabor,
  ],
  ({ workOrders, invoices }, { woMap }, labor) => {
    const foremen = new Map<string, CrewMetrics & { gf: string }>();
    const getForeman = (workOrder?: WorkOrder) => {
      const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
      const key = JSON.stringify([generalForeman, foreman]);
      let row = foremen.get(key);
      if (!row) {
        row = { ...newRow(key, foreman), gf: generalForeman };
        foremen.set(key, row);
      }
      return row;
    };

    for (const order of workOrders) getForeman(order).wos += 1;

    for (const { invoice, workOrder } of invoices) {
      if (!workOrder) continue;
      const row = getForeman(workOrder);
      row.revenue += invoice.total;
    }

    for (const { entry, cost } of labor) {
      const row = getForeman(woMap.get(entry.work_order_number.trim()));
      row.shifts += 1;
      row.hours += entry.shift_hours;
      row.expense += cost;
    }

    const generalForemen = new Map<string, CrewMetrics>();
    const foremanRows = Array.from(foremen.values(), (row) => {
      row.margin = row.revenue - row.expense;

      const general = generalForemen.get(row.gf) ?? newRow(row.gf, row.gf);
      general.wos += row.wos;
      general.hours += row.hours;
      general.shifts += row.shifts;
      general.revenue += row.revenue;
      general.expense += row.expense;
      general.margin = general.revenue - general.expense;
      generalForemen.set(row.gf, general);
      return row;
    });

    return { gfs: [...generalForemen.values()], foremen: foremanRows };
  }
);

// Work orders in production use both spellings for Tyler. Keep spelling aliases
// explicit so similar names belonging to different people stay separate.
const foremanAliases = new Map([['tyler poldervart', 'Tyler Poldevart']]);
const getForemanDisplayName = (name: string) => foremanAliases.get(normalizeEmployeeKey(name)) ?? name;
const getForemanKey = (name: string) => normalizeEmployeeKey(getForemanDisplayName(name));

const selectForemanNamesByKey = createSelector([selectWorkOrders], (workOrders) => {
  const namesByKey = new Map<string, Set<string>>();
  for (const order of workOrders) {
    const { foreman } = getWorkOrderCrew(order);
    const key = getForemanKey(foreman);
    const names = namesByKey.get(key) ?? new Set<string>();
    names.add(foreman);
    namesByKey.set(key, names);
  }
  return namesByKey;
});

type ForemanPerformanceRow = CrewMetrics & { filterNames: string[] };

export const selectCrewPerformanceMetrics = createSelector(
  [selectCrewMetrics, selectForemanNamesByKey],
  ({ gfs, foremen }, namesByKey) => {
    const foremenByName = new Map<string, ForemanPerformanceRow>();
    for (const row of foremen) {
      const key = getForemanKey(row.name);
      const total = foremenByName.get(key);
      if (!total) {
        foremenByName.set(key, {
          ...row,
          key,
          name: getForemanDisplayName(row.name),
          filterNames: [...(namesByKey.get(key) ?? [row.name])],
        });
        continue;
      }

      total.gf = undefined;
      total.wos += row.wos;
      total.hours += row.hours;
      total.shifts += row.shifts;
      total.revenue += row.revenue;
      total.expense += row.expense;
      total.margin += row.margin;
    }

    return { gfs, foremen: [...foremenByName.values()] };
  }
);
