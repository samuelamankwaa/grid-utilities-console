import { createSelector } from '@reduxjs/toolkit';
import { RootState } from './store';
import { buildLaborCalcContext } from '../utils/laborCost';
import { parseExcelDate } from '../utils/helpers';
import type { WorkOrder } from '../types/schemas';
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

export const selectFilteredLaborEntries = createSelector(
  [selectLaborEntries, selectLaborCalcContext, (state: RootState) => state.filters],
  (entries, { woMap }, filters) => entries.filter((entry) => {
    const number = entry.work_order_number.trim();
    if (!matchesWorkOrderScope(filters, number, woMap.get(number))) return false;

    const shiftDate = parseExcelDate(entry.shift_date) ?? parseExcelDate(entry.start_date);
    return matchesReportDates(filters, shiftDate);
  })
);
