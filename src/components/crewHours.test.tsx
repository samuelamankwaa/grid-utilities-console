import { configureStore } from '@reduxjs/toolkit';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import filtersReducer, { setFilters } from '../store/filtersSlice';
import { LaborEntrySchema, WorkOrderSchema } from '../types/schemas';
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
  it('shows the same actual shift hours in both views with a crew and date filter', () => {
    const store = configureStore({
      reducer: {
        filters: filtersReducer,
        db: () => ({ workOrders, laborEntries, invoices: [], dailyExpenseRate: 5800, laborRateCategories: [], employeePositions: {} }),
        auth: () => ({ currentUser: { role: 'Supervisor' } }),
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
});
