import { configureStore } from '@reduxjs/toolkit';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import { selectCrewMetrics } from '../store/crewMetricsSelectors';
import { selectDashboardLabor, selectDashboardMarginByDate } from '../store/selectors';
import filtersReducer, { setFilters } from '../store/filtersSlice';
import type { RootState } from '../store/store';
import { LaborEntrySchema, WorkOrderSchema } from '../types/schemas';
import { runSyntheticJoin } from '../utils/helpers';
import { CrewMetricsTable } from './CrewMetricsTable';
import TimesheetTab from './TimesheetTab';

const workOrders = [
  WorkOrderSchema.parse({
    work_order_number: '10',
    foreman: 'Alex Foreman',
    general_foreman: 'Casey',
    date_work_completed: '2026-11-25',
  }),
  WorkOrderSchema.parse({
    work_order_number: '20', foreman: 'Alex Foreman', general_foreman: 'Morgan',
  }),
];

const laborEntries = [
  { number: '10', date: '2026-11-30', hours: 7.5 },
  { number: '10', date: '2026-11-30', hours: 4.25 },
  { number: '10', date: '2026-11-29', hours: 8 },
  { number: '20', date: '2026-11-30', hours: 6 },
].map(({ number, date, hours }) => LaborEntrySchema.parse({
  work_order_number: number,
  employee_name: 'Field Worker',
  shift_date: date,
  shift_hours: hours,
  hourly_rate: 25,
  line_labor_cost: 0,
}));

describe('crew and timesheet reporting', () => {
  it('keeps shift-date filtering for employee dashboard and timesheet users without invoice access', () => {
    const store = configureStore({
      reducer: {
        filters: filtersReducer,
        db: () => ({ workOrders, laborEntries, invoices: [], laborRateCategories: [], employeePositions: {} }),
        auth: () => ({ currentUser: { role: 'Employee' } }),
      },
    });
    store.dispatch(setFilters({ generalForeman: 'Casey', startDate: '2026-11-30', endDate: '2026-11-30' }));

    const crew = renderToStaticMarkup(<Provider store={store}><CrewMetricsTable /></Provider>);
    const timesheets = renderToStaticMarkup(<Provider store={store}><TimesheetTab /></Provider>);

    expect(crew).toContain('Alex Foreman');
    expect(crew).toContain('11.75 hrs');
    expect(crew).not.toContain('Complete %');
    expect(crew).not.toContain('Booked Days');
    expect(timesheets).toMatch(/>11\.75 hrs<\/h1>/);
  });

  it('uses the inclusive Coupa date range to select invoices, orders, and linked hours in both crew rollups', () => {
    const orders = [
      { number: '10', foreman: 'Alex', gf: 'Casey', date: '2026-11-01' },
      { number: '11', foreman: 'Alex', gf: 'Casey', date: '2026-10-31' },
      { number: '12', foreman: 'Avery', gf: 'Casey', date: '2026-11-15' },
      { number: '20', foreman: 'Morgan', gf: 'Taylor', date: '2026-10-01' },
    ].map(({ number, foreman, gf, date }) => WorkOrderSchema.parse({
      work_order_number: number, foreman, general_foreman: gf, date_work_completed: date,
    }));

    const shifts = [
      { work_order_number: '10', shift_date: '11/1/2026', shift_hours: 7.5, line_labor_cost: 200 },
      { work_order_number: '11', shift_date: 'unavailable', start_date: '2026-11-15', shift_hours: 4.25, line_labor_cost: 120 },
      { work_order_number: '11', shift_date: '2026-11-16', shift_hours: 50, line_labor_cost: 1300 },
      { work_order_number: '12', shift_date: '2026-11-15', shift_hours: 8, line_labor_cost: 250 },
    ].map((row) => LaborEntrySchema.parse({
      ...row, employee_name: 'Field Worker', hourly_rate: 25,
    }));

    const invoices = runSyntheticJoin([
      { id: 'a', invoice_number: '1', work_order_number: '11', po_number: 'WO_20_previous', created_date: '2026-11-01', total: 10000 },
      { id: 'b', invoice_number: '2', work_order_number: '10', created_date: '11/01/2026', total: 400.25 },
      { id: 'c', invoice_number: '3', work_order_number: '10', created_date: '2026-11-15T23:59:59Z', total: 9000 },
      { id: 'd', invoice_number: '4', work_order_number: '10', created_date: '2026-10-31', total: 1400 },
      { id: 'e', invoice_number: '5', work_order_number: '10', created_date: '2026-11-16', total: 4000 },
      { id: 'f', invoice_number: '6', work_order_number: '20', created_date: '2026-11-17', total: 600 },
    ], orders);
    invoices.push({ ...invoices[0], invoice_number: 'missing-date', work_order_number: '12',
      created_date: null, created_at: '2026-11-12T15:00:00Z', total: 2000 });
    const db: RootState['db'] = {
      workOrders: orders,
      laborEntries: shifts,
      invoices,
      laborRateCategories: [],
      employeePositions: {},
      employeePositionsLoadError: null,
      overrides: {},
      reconciliationSummary: null,
      status: 'succeeded',
    };
    const auth: RootState['auth'] = {
      currentUser: { id: 'supervisor', email: 'supervisor@example.com', name: 'Supervisor', role: 'Supervisor', createdAt: '2026-11-01' },
      previewRole: null,
      isAuthenticated: true,
      isCheckingSession: false,
      isLoading: false,
      authError: null,
    };
    const store = configureStore({ reducer: { filters: filtersReducer, db: () => db, auth: () => auth } });
    const metrics = () => selectCrewMetrics(store.getState());

    store.dispatch(setFilters({ startDate: '2026-11-01', endDate: '2026-11-15' }));
    expect(metrics().foremen).toEqual([
      expect.objectContaining({ name: 'Alex', wos: 2, hours: 61.75, revenue: 19400.25, expense: 1620, margin: 17780.25 }),
    ]);
    expect(metrics().gfs).toEqual([
      expect.objectContaining({ name: 'Casey', wos: 2, hours: 61.75, revenue: 19400.25, expense: 1620, margin: 17780.25 }),
    ]);
    expect(selectDashboardMarginByDate(store.getState())).toEqual([
      { date: '2026-11-01', revenue: 10400.25, laborCost: 1620, margin: 8780.25 },
      { date: '2026-11-15', revenue: 9000, laborCost: 0, margin: 9000 },
    ]);

    store.dispatch(setFilters({ startDate: '2026-11-15', endDate: '2026-11-15' }));
    expect(metrics().foremen).toContainEqual(
      expect.objectContaining({ name: 'Alex', wos: 1, hours: 7.5, revenue: 9000, expense: 200, margin: 8800 })
    );
    const crew = renderToStaticMarkup(<Provider store={store}><CrewMetricsTable /></Provider>);
    expect(crew).toContain('$8,800.00');

    store.dispatch(setFilters({ startDate: '2026-11-17', endDate: '2026-11-17' }));
    expect(selectDashboardLabor(store.getState())).toEqual([]);
    expect(metrics().foremen).toEqual([
      expect.objectContaining({ name: 'Morgan', hours: 0, revenue: 600, expense: 0, margin: 600 }),
    ]);
  });
});
