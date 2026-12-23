import { configureStore } from '@reduxjs/toolkit';
import { beforeEach, expect, it, vi } from 'vitest';
import { LaborEntrySchema, MasterJoinedSchema, WorkOrderUploadSchema } from '../types/schemas';
import dbReducer, { uploadJoinedMasterThunk, uploadTimesheetThunk, uploadWorkOrdersThunk } from './dbSlice';
import authReducer from './authSlice';
import filtersReducer from './filtersSlice';
import { selectCrewPerformanceMetrics } from './crewMetricsSelectors';

const upsert = vi.hoisted(() => vi.fn(async (_rows: unknown[], _options: unknown) => ({ error: null })));
vi.mock('../utils/supabaseClient', () => ({ supabase: { from: () => ({ upsert }) } }));

const makeStore = () => configureStore({ reducer: { db: dbReducer, auth: authReducer, filters: filtersReducer } });

const revisions = [
  { work_order_number: '124060427', foreman: 'Gabriel Lieb', server_updated_at: '2026-11-09 17:55:07 UTC' },
  { work_order_number: '124060427', foreman: 'Tyler Poldervart', server_updated_at: '2026-11-09T07:38:56-05:00' },
];

beforeEach(() => upsert.mockClear());

it('keeps the latest Fulcrum revision and reassigns existing shift hours and cost without a timesheet reimport', async () => {
  const store = makeStore();
  await store.dispatch(uploadWorkOrdersThunk([WorkOrderUploadSchema.parse(revisions[1])])).unwrap();
  const shift = LaborEntrySchema.parse({
    id: 'shift', work_order_number: '124060427', employee_name: 'Worker', shift_date: '2026-11-04',
    shift_hours: 10, hourly_rate: 50, line_labor_cost: 600,
  });
  store.dispatch(uploadTimesheetThunk.fulfilled([shift], 'seed', [shift]));
  expect(selectCrewPerformanceMetrics(store.getState()).foremen).toEqual([
    expect.objectContaining({ name: 'Tyler Poldevart', hours: 10, expense: 600 }),
  ]);

  for (const rows of [revisions, [...revisions].reverse()]) {
    const imported = await store.dispatch(uploadWorkOrdersThunk(rows.map((row) => WorkOrderUploadSchema.parse(row)))).unwrap();
    expect(imported).toEqual([expect.objectContaining({ work_order_number: '124060427', foreman: 'Gabriel Lieb' })]);
  }
  expect(upsert.mock.lastCall?.[0][0]).not.toHaveProperty('server_updated_at');
  expect(store.getState().db.laborEntries).toHaveLength(1);
  expect(selectCrewPerformanceMetrics(store.getState()).foremen).toEqual([
    expect.objectContaining({ name: 'Gabriel Lieb', hours: 10, expense: 600 }),
  ]);
});

it('keeps the master upload invoices and uses the same work-order revision rules', async () => {
  const store = makeStore();
  const imported = await store.dispatch(uploadJoinedMasterThunk([
    ...revisions.map((row, index) => MasterJoinedSchema.parse({ ...row, invoice_number: `invoice-${index}` })),
    MasterJoinedSchema.parse({ work_order_number: '124060427', foreman: 'Unknown date', server_updated_at: 'invalid' }),
    MasterJoinedSchema.parse({ work_order_number: '44', foreman: 'First legacy row' }),
    MasterJoinedSchema.parse({ work_order_number: '44', foreman: 'Last legacy row' }),
    MasterJoinedSchema.parse({ work_order_number: '45', foreman: 'Assigned', server_updated_at: '2026-11-01 00:00:00 UTC' }),
    MasterJoinedSchema.parse({ work_order_number: '45', foreman: '', server_updated_at: '2026-11-02 00:00:00 UTC' }),
  ])).unwrap();

  expect(imported.workOrders.map(({ foreman }) => foreman)).toEqual(['Gabriel Lieb', 'Last legacy row', 'Unassigned Foreman']);
  expect(imported.invoices.map(({ invoice_number }) => invoice_number)).toEqual(['invoice-0', 'invoice-1']);
});
