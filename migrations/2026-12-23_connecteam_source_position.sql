BEGIN;

ALTER TABLE public.connecteam_labor_entries
    ADD COLUMN IF NOT EXISTS source_position TEXT;

CREATE OR REPLACE FUNCTION public.import_connecteam_labor_entries(entries jsonb)
RETURNS SETOF public.connecteam_labor_entries
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF COALESCE(public.current_user_role(), '') NOT IN ('Supervisor', 'Admin') THEN
        RAISE EXCEPTION 'Only Supervisors and Admins can import timesheets.' USING ERRCODE = '42501';
    END IF;

    WITH uploaded AS (
        SELECT entry.*, public.connecteam_import_key(
            entry.work_order_number, entry.employee_name, entry.shift_date, entry.start_date, entry.end_date,
            entry.clock_in, entry.clock_out, entry.shift_hours, entry.hourly_rate, entry.ot_hours, entry.dt_hours
        ) AS shift_key
        FROM ROWS FROM (
            pg_catalog.jsonb_populate_recordset(NULL::public.connecteam_labor_entries, entries)
        ) WITH ORDINALITY AS entry
    ), distinct_shifts AS (
        SELECT DISTINCT ON (shift_key) uploaded.*,
            min(lower(btrim(source_position))) OVER (PARTITION BY shift_key) AS first_position,
            max(lower(btrim(source_position))) OVER (PARTITION BY shift_key) AS last_position
        FROM uploaded
        ORDER BY shift_key, ordinality
    )
    INSERT INTO public.connecteam_labor_entries AS stored (
        work_order_number, employee_name, shift_date, start_date, end_date, clock_in, clock_out,
        shift_hours, hourly_rate, ot_hours, ot_cost, dt_hours, dt_cost,
        benefits_rate, benefits_cost, line_labor_cost, role_category, source_position
    )
    SELECT work_order_number, employee_name, shift_date, start_date, end_date, clock_in, clock_out,
        shift_hours, hourly_rate, ot_hours, ot_cost, dt_hours, dt_cost, benefits_rate, benefits_cost,
        line_labor_cost, role_category,
        -- Conflicting source roles recorded for one shift give no evidence of who led it.
        CASE WHEN first_position IS DISTINCT FROM last_position THEN '' ELSE first_position END
    FROM distinct_shifts
    -- Acquire conflict locks consistently across overlapping uploads.
    ORDER BY shift_key
    ON CONFLICT (import_key) DO UPDATE SET source_position = EXCLUDED.source_position
    WHERE EXCLUDED.source_position IS NOT NULL
        AND stored.source_position IS DISTINCT FROM EXCLUDED.source_position;

    -- Uploaded source evidence can be backfilled on an existing shift without
    -- changing the shift identity, its stored costs, or its work order number.
    RETURN QUERY
    SELECT stored.*
    FROM public.connecteam_labor_entries AS stored
    JOIN (
        SELECT DISTINCT public.connecteam_import_key(
            entry.work_order_number, entry.employee_name, entry.shift_date, entry.start_date, entry.end_date,
            entry.clock_in, entry.clock_out, entry.shift_hours, entry.hourly_rate, entry.ot_hours, entry.dt_hours
        ) AS import_key
        FROM pg_catalog.jsonb_populate_recordset(NULL::public.connecteam_labor_entries, entries) AS entry
    ) AS uploaded ON stored.import_key = uploaded.import_key;
END;
$$;

COMMIT;
