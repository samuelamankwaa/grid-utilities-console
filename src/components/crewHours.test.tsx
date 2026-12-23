import { configureStore } from '@reduxjs/toolkit';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it, vi } from 'vitest';
import { selectCrewMetrics, selectCrewPerformanceMetrics } from '../store/crewMetricsSelectors';
import { selectDashboardLabor, selectDashboardMarginByDate } from '../store/selectors';
import filtersReducer, { setFilters } from '../store/filtersSlice';
import type { RootState } from '../store/store';
import { LaborEntrySchema, WorkOrderSchema } from '../types/schemas';
import { getFilterFingerprint, runSyntheticJoin } from '../utils/helpers';
import { CrewMetricsTable } from './CrewMetricsTable';
import { Kpis } from './Kpis';
import { ServiceMap } from './ServiceMap';
import TimesheetTab from './TimesheetTab';

vi.mock('../utils/supabaseClient', () => ({ supabase: {} }));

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
  it('attributes shifts only to a single source foreman on the same unassigned order and date', () => {
    const orders = [
      { work_order_number: '10', general_foreman: 'Casey' },
      { work_order_number: '20', general_foreman: 'Casey', foreman: 'Assigned Foreman' },
    ].map((row) => WorkOrderSchema.parse(row));
    const shifts = [
      ['10', '11/1/2026', 'Robert Renteria', 'Foreman', 2, 100],
      ['10', '2026-11-01', ' Robert  Renteria ', 'foreman', 1, 50],
      ['10', '2026-11-01', 'Field Worker', 'Groundman', 3, 150],
      ['10', '2026-11-01', 'General Lead', 'General Foreman', 4, 200],
      ['10', '2026-11-02', 'Robert Renteria', 'Foreman', 5, 250],
      ['10', '2026-11-02', 'Avery', 'Foreman', 6, 300],
      ['10', '2026-11-03', 'Field Worker', null, 7, 350],
      ['20', '2026-11-01', 'Avery', 'Foreman', 8, 400],
      ['UNKNOWN', '2026-11-01', 'Avery', 'Foreman', 9, 450],
      ['30', '2026-11-01', 'Avery', 'Foreman', 10, 500],
    ].map(([number, date, name, position, hours, cost]) => LaborEntrySchema.parse({
      work_order_number: number, shift_date: date, employee_name: name, source_position: position,
      shift_hours: hours, hourly_rate: 50, line_labor_cost: cost, role_category: 'Foreman',
    }));
    const db: RootState['db'] = {
      workOrders: orders, laborEntries: shifts, invoices: [], laborRateCategories: [], employeePositions: {},
      employeePositionsLoadError: null, overrides: {}, reconciliationSummary: null, status: 'succeeded',
    };
    const auth: RootState['auth'] = {
      currentUser: null, previewRole: null, isAuthenticated: false, isCheckingSession: false, isLoading: false, authError: null,
    };
    const store = configureStore({ reducer: { filters: filtersReducer, db: () => db, auth: () => auth } });
    const metrics = () => selectCrewPerformanceMetrics(store.getState()).foremen;
    const inferred = metrics().find(({ name }) => name === 'Robert "RJ" Renteria');
    expect(inferred).toMatchObject({ wos: 0, shifts: 4, hours: 10, expense: 500, revenue: 0 });
    expect(metrics().find(({ name }) => name === 'Assigned Foreman')).toMatchObject({ hours: 8, expense: 400 });
    expect(metrics().find(({ name }) => name === 'Unassigned Foreman')).toMatchObject({ wos: 1, hours: 37, expense: 1850 });

    store.dispatch(setFilters({ foreman: inferred!.filterNames, startDate: '2026-11-01', endDate: '2026-11-02' }));
    expect(metrics()).toEqual([expect.objectContaining({ name: 'Robert "RJ" Renteria', hours: 10, expense: 500 })]);
    expect(selectDashboardLabor(store.getState())).toHaveLength(4);
    const timesheet = renderToStaticMarkup(<Provider store={store}><TimesheetTab /></Provider>);
    expect(timesheet).toContain('10.0 hrs');
    expect(timesheet).toContain('$500.00');
  });

  it('groups foremen consistently in the table and chart and identifies crews without linked shifts', () => {
    const orders = [
      ['40', 'Tyler Poldevart', 'Casey'],
      ['41', 'Tyler Poldervart', 'Morgan'],
      ['42', 'Jake Cleveland', 'Morgan'],
      ['43', 'Unassigned Foreman', 'Casey'],
    ].map(([number, foreman, generalForeman]) => WorkOrderSchema.parse({
      work_order_number: number, foreman, general_foreman: generalForeman,
    }));
    const shifts = [
      { work_order_number: '41', shift_date: '2026-11-13', shift_hours: 10, line_labor_cost: 1566.9 },
      { work_order_number: '41', shift_date: '2026-11-04', shift_hours: 10, line_labor_cost: 879.3 },
      { work_order_number: '43', shift_date: '2026-11-13', shift_hours: 8, line_labor_cost: 400 },
      { work_order_number: 'UNKNOWN', shift_date: '2026-11-13', shift_hours: 11, line_labor_cost: 900 },
    ].map((row) => LaborEntrySchema.parse({ ...row, employee_name: 'Tyler Poldevart', hourly_rate: 57.3 }));
    const invoices = runSyntheticJoin([
      { invoice_number: '40', work_order_number: '40', created_date: '2026-11-13', total: 2000 },
      { invoice_number: '41', work_order_number: '41', created_date: '2026-11-13', total: 3000 },
      { invoice_number: '43', work_order_number: '43', created_date: '2026-11-13', total: 1500 },
    ], orders);
    const db: RootState['db'] = {
      workOrders: orders, laborEntries: shifts, invoices, laborRateCategories: [], employeePositions: {},
      employeePositionsLoadError: null, overrides: {}, reconciliationSummary: null, status: 'succeeded',
    };
    const auth: RootState['auth'] = {
      currentUser: { id: 'supervisor', email: 'supervisor@example.com', name: 'Supervisor', role: 'Supervisor', createdAt: '2026-11-01' },
      previewRole: null, isAuthenticated: true, isCheckingSession: false, isLoading: false, authError: null,
    };
    const store = configureStore({
      reducer: { filters: filtersReducer, db: () => db, auth: () => auth },
    });
    const metrics = () => selectCrewPerformanceMetrics(store.getState()).foremen;
    expect(metrics()).toEqual([
      expect.objectContaining({ name: 'Tyler Poldevart', wos: 2, shifts: 2, hours: 20, expense: 2446.2, revenue: 5000, margin: 2553.8,
        filterNames: ['Tyler Poldevart', 'Tyler Poldervart'] }),
      expect.objectContaining({ name: 'Jake Cleveland', wos: 1, shifts: 0, hours: 0, expense: 0 }),
      expect.objectContaining({ name: 'Unassigned Foreman', shifts: 2, hours: 19, expense: 1300, margin: 200 }),
    ]);
    const crew = renderToStaticMarkup(<Provider store={store}><CrewMetricsTable /></Provider>);
    const jakeRow = crew.split('</tr>').find((row) => row.includes('Jake Cleveland'));
    expect(jakeRow).toContain('No linked shifts');
    expect(jakeRow).toContain('aria-label="No linked shifts">—');

    const chart = renderToStaticMarkup(<Provider store={store}><ServiceMap /></Provider>);
    expect(chart).toMatch(/>Foreman<\/h3><span[^>]*>3 total · sorted by margin/);

    store.dispatch(setFilters({ foreman: metrics()[0].filterNames, startDate: '2026-11-13', endDate: '2026-11-13' }));
    expect(metrics()).toEqual([
      expect.objectContaining({ name: 'Tyler Poldevart', wos: 2, shifts: 1, hours: 10, expense: 1566.9 }),
    ]);
  });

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

  it('shows the same labor total on both tabs using shift dates and filters revenue by invoice date', () => {
    const orders = [
      { number: '10', foreman: 'Alex', gf: 'Casey', date: '2026-11-01' },
      { number: '11', foreman: 'Alex', gf: 'Casey', date: '2026-10-31' },
      { number: '12', foreman: 'Avery', gf: 'Casey', date: '2026-11-15' },
      { number: '20', foreman: 'Morgan', gf: 'Taylor', date: '2026-10-01' },
      { number: '21', foreman: 'Alex', gf: 'Taylor', date: '2026-11-16' },
    ].map(({ number, foreman, gf, date }) => WorkOrderSchema.parse({
      work_order_number: number, foreman, general_foreman: gf, date_work_completed: date,
    }));

    const shifts = [
      { work_order_number: '10', shift_date: '11/1/2026', shift_hours: 7.5, line_labor_cost: 200 },
      { work_order_number: '11', shift_date: 'unavailable', start_date: '2026-11-15', shift_hours: 4.25, line_labor_cost: 120 },
      { work_order_number: '11', shift_date: '2026-11-16', shift_hours: 50, line_labor_cost: 1300 },
      { work_order_number: '12', shift_date: '2026-11-15', shift_hours: 8, line_labor_cost: 250.45 },
      { work_order_number: '21', shift_date: '2026-11-16', shift_hours: 7, line_labor_cost: 200 },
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
      { id: 'g', invoice_number: '7', work_order_number: '21', created_date: '2026-11-16', total: 1000 },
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
    const filters = filtersReducer(undefined, setFilters({ startDate: '2026-11-01', endDate: '2026-11-15' }));
    db.overrides[getFilterFingerprint(filters)] = { add_amount: 50, remove_amount: 0 };
    const store = configureStore({
      reducer: { filters: filtersReducer, db: () => db, auth: () => auth },
      preloadedState: { filters, db, auth },
    });
    const metrics = () => selectCrewMetrics(store.getState());

    expect(metrics().foremen).toEqual([
      expect.objectContaining({ name: 'Alex', wos: 2, hours: 11.75, revenue: 19400.25, expense: 320, margin: 19080.25 }),
      expect.objectContaining({ name: 'Avery', wos: 0, hours: 8, revenue: 0, expense: 250.45, margin: -250.45 }),
    ]);
    expect(metrics().gfs).toEqual([
      expect.objectContaining({ name: 'Casey', wos: 2, hours: 19.75, revenue: 19400.25, expense: 570.45, margin: 19400.25 - 570.45 }),
    ]);
    expect(selectDashboardMarginByDate(store.getState())).toEqual([
      { date: '2026-11-01', revenue: 10400.25, laborCost: 200, margin: 10200.25 },
      { date: '2026-11-15', revenue: 9000, laborCost: 370.45, margin: 9000 - 370.45 },
    ]);
    const dashboard = renderToStaticMarkup(<Provider store={store}><Kpis /></Provider>);
    const timesheets = renderToStaticMarkup(<Provider store={store}><TimesheetTab /></Provider>);
    expect(dashboard).toMatch(/>\$570\.45<\/h1>/);
    expect(timesheets).toMatch(/>\$570\.45<\/h1>/);
    expect(dashboard).toContain('Adjusted expense for margin $620.45');

    store.dispatch(setFilters({ startDate: '2026-11-15', endDate: '2026-11-15' }));
    expect(metrics().foremen).toContainEqual(
      expect.objectContaining({ name: 'Alex', wos: 1, hours: 4.25, revenue: 9000, expense: 120, margin: 8880 })
    );
    const crew = renderToStaticMarkup(<Provider store={store}><CrewMetricsTable /></Provider>);
    expect(crew).toContain('$8,880.00');

    store.dispatch(setFilters({ startDate: '2026-11-17', endDate: '2026-11-17' }));
    expect(selectDashboardLabor(store.getState())).toEqual([]);
    expect(metrics().foremen).toEqual([
      expect.objectContaining({ name: 'Morgan', hours: 0, revenue: 600, expense: 0, margin: 600 }),
    ]);

    store.dispatch(setFilters({ startDate: '2026-11-16', endDate: '2026-11-16' }));
    const tableMetrics = selectCrewPerformanceMetrics(store.getState());
    expect(tableMetrics.foremen).toEqual([
      expect.objectContaining({ name: 'Alex', wos: 2, hours: 57, revenue: 5000, expense: 1500, margin: 3500 }),
    ]);
    expect(tableMetrics.gfs).toEqual([
      expect.objectContaining({ name: 'Casey', wos: 1, hours: 50, revenue: 4000, expense: 1300, margin: 2700 }),
      expect.objectContaining({ name: 'Taylor', wos: 1, hours: 7, revenue: 1000, expense: 200, margin: 800 }),
    ]);
    expect(metrics().foremen).toHaveLength(2);

    store.dispatch(setFilters({ startDate: '2026-11-15', endDate: '2026-11-15', foreman: ['Alex'] }));
    expect(selectCrewPerformanceMetrics(store.getState()).foremen).toEqual([
      expect.objectContaining({ name: 'Alex', gf: 'Casey', hours: 4.25, expense: 120 }),
    ]);

    store.dispatch(setFilters({ startDate: '2026-11-16', endDate: '2026-11-16' }));
    expect(selectCrewPerformanceMetrics(store.getState()).foremen).toEqual([
      expect.objectContaining({ name: 'Alex', hours: 57, expense: 1500 }),
    ]);
  });
});
