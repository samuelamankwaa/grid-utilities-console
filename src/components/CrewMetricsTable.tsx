import React, { useMemo, useState, useEffect } from 'react';
import { formatCurrency, formatHours } from '../utils/helpers';
import { useSelector, useDispatch } from 'react-redux';
import { RootState, AppDispatch } from '../store/store';
import { setFilters } from '../store/filtersSlice';
import { selectCrewPerformanceMetrics, type CrewMetrics } from '../store/crewMetricsSelectors';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export const CrewMetricsTable: React.FC = () => {
  const dispatch = useDispatch<AppDispatch>();
  const filters = useSelector((state: RootState) => state.filters);
  const metrics = useSelector(selectCrewPerformanceMetrics);
  const { currentUser } = useSelector((state: RootState) => state.auth);

  const role = currentUser?.role || 'Supervisor';
  const isSupervisor = role === 'Supervisor';
  const isEmployee = role === 'Employee';

  const [viewMode, setViewMode] = useState<'General Foreman' | 'Foreman'>('Foreman');

  // Pagination state
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  const currentRows = viewMode === 'General Foreman' ? metrics.gfs : metrics.foremen;

  // Reset pagination on view mode, filter, or page size change
  useEffect(() => {
    setCurrentPage(1);
  }, [viewMode, filters, pageSize]);

  // Paginated rows calculation
  const totalPages = Math.max(1, Math.ceil(currentRows.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, currentRows.length);
  const paginatedRows = useMemo(() => {
    return currentRows.slice(startIndex, endIndex);
  }, [currentRows, startIndex, endIndex]);

  const handleRowClick = (row: CrewMetrics & { filterNames?: string[] }) => {
    if (row.filterNames) {
      dispatch(setFilters({ foreman: row.filterNames }));
    } else {
      dispatch(setFilters({ generalForeman: row.name, foreman: [] }));
    }
  };

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 select-none overflow-x-auto font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
        <div>
          <h2 className="text-lg font-bold text-slate-800 my-0">Crew Performance Metrics</h2>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            {isEmployee
              ? 'Select a crew to filter the dashboard. Work orders use their reporting date and hours use the Connecteam shift date.'
              : 'Select a crew to filter the dashboard. Revenue and work orders use Coupa invoice dates. Hours and labor cost use Connecteam shift dates.'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {filters.generalForeman === 'All crews' && filters.foreman.length > 0 && (
            <button type="button" onClick={() => dispatch(setFilters({ foreman: [] }))}
              className="rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50">
              Clear foreman filter
            </button>
          )}
          <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
            <button
              onClick={() => setViewMode('General Foreman')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                viewMode === 'General Foreman' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              General Foreman
            </button>
            <button
              onClick={() => setViewMode('Foreman')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                viewMode === 'Foreman' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Foreman
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <label className="text-[11px] font-semibold text-slate-400">Rows:</label>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="bg-slate-50 border border-slate-200 text-xs text-slate-700 rounded-lg px-2 py-1 focus:outline-none focus:border-blue-500"
            >
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>
        </div>
      </div>

      <table className="w-full border-collapse text-left text-xs text-slate-600 min-w-[700px]">
        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
          <tr>
            <th className="py-3 px-4 font-semibold">{viewMode === 'General Foreman' ? 'General Foreman' : 'Foreman'}</th>
            <th className="py-3 px-4 font-semibold text-right">WOs</th>
            <th className="py-3 px-4 font-semibold text-right">Hours Worked</th>
            {!isEmployee && <th className="py-3 px-4 font-semibold text-right">Revenue</th>}
            {!isEmployee && <th className="py-3 px-4 font-semibold text-right">Labor Cost</th>}
            {isSupervisor && <th className="py-3 px-4 font-semibold text-right">Margin</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {paginatedRows.map(row => (
            <tr
              key={row.key}
              onClick={() => handleRowClick(row)}
              className="border-b border-slate-100 hover:bg-slate-50 transition-colors duration-150 cursor-pointer"
            >
              <td className="py-3 px-4 font-bold text-slate-800">{row.name}</td>
              <td className="py-3 px-4 text-right font-mono">{row.wos}</td>
              <td className="py-3 px-4 text-right font-mono">
                {row.shifts > 0 ? formatHours(row.hours) : (
                  <span className="font-sans text-slate-500">No linked shifts</span>
                )}
              </td>
              {!isEmployee && <td className="py-3 px-4 text-right font-mono">{formatCurrency(row.revenue)}</td>}
              {!isEmployee && (
                <td className="py-3 px-4 text-right font-mono text-red-600">
                  {row.shifts > 0 ? formatCurrency(row.expense) : (
                    <span className="text-slate-500" aria-label="No linked shifts">—</span>
                  )}
                </td>
              )}
              {isSupervisor && (
                <td
                  className={`py-3 px-4 text-right font-mono font-bold ${
                    row.margin >= 0 ? 'text-emerald-600' : 'text-red-600'
                  }`}
                >
                  {formatCurrency(row.margin)}
                </td>
              )}
            </tr>
          ))}
          {paginatedRows.length === 0 && (
            <tr>
              <td colSpan={3 + (isEmployee ? 0 : 2) + (isSupervisor ? 1 : 0)} className="py-8 text-center text-slate-400">
                No crew performance records found for current filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Pagination Bar */}
      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-slate-500">
        <div className="font-medium">
          {currentRows.length === 0 ? (
            <span>0 entries</span>
          ) : (
            <span>
              Showing <strong className="text-slate-800">{startIndex + 1}</strong> to{' '}
              <strong className="text-slate-800">{endIndex}</strong> of{' '}
              <strong className="text-slate-800">{currentRows.length}</strong> {viewMode === 'General Foreman' ? 'General Foremen' : 'Foremen'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 select-none">
          <button
            onClick={() => setCurrentPage(1)}
            disabled={safeCurrentPage <= 1}
            className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="First Page"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={safeCurrentPage <= 1}
            className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Previous Page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <span className="px-2.5 py-1 font-mono text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg">
            Page <strong className="text-blue-600">{safeCurrentPage}</strong> of {totalPages}
          </span>

          <button
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={safeCurrentPage >= totalPages}
            className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Next Page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setCurrentPage(totalPages)}
            disabled={safeCurrentPage >= totalPages}
            className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Last Page"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
export default CrewMetricsTable;
