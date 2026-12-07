import React, { useMemo } from 'react';
import { getWorkOrderCrew, selectDashboardInvoices } from '../store/selectors';
import { useSelector } from 'react-redux';
import { RootState } from '../store/store';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { motion } from 'framer-motion';

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    const margin = payload[0].value;
    const isPositive = margin >= 0;
    return React.createElement('div', { className: 'bg-white/95 backdrop-blur-md p-3 rounded-xl shadow-xl border border-slate-100 flex flex-col gap-1 min-w-[150px] z-50' },
      React.createElement('p', { className: 'text-[10px] font-bold text-slate-400 uppercase tracking-wider' }, `Date: ${label}`),
      React.createElement('div', { className: 'flex items-center justify-between gap-4 mt-0.5' },
        React.createElement('span', { className: 'text-xs text-slate-600 font-medium' }, 'Margin'),
        React.createElement('span', { 
          className: 'text-xs font-extrabold ' + (isPositive ? 'text-emerald-600' : 'text-rose-600') 
        }, (isPositive ? '' : '-') + '$' + Math.abs(Math.round(margin)).toLocaleString())
      )
    );
  }
  return null;
};

export const ProfitMarginOverTime: React.FC = () => {
  const { startDate, endDate } = useSelector((state: RootState) => state.filters);
  const invoices = useSelector(selectDashboardInvoices);
  const dailyExpenseRate = useSelector((state: RootState) => state.db.dailyExpenseRate);

  const data = useMemo(() => {
    const days = new Map<string, { revenue: number; crews: Set<string> }>();
    for (const { invoice, date, workOrder } of invoices) {
      if (!date || !workOrder) continue;
      const day = days.get(date) ?? { revenue: 0, crews: new Set<string>() };
      const { generalForeman, foreman } = getWorkOrderCrew(workOrder);
      day.revenue += invoice.total;
      day.crews.add(JSON.stringify([generalForeman, foreman]));
      days.set(date, day);
    }
    const dates = [...days.keys()].sort();
    const latest = dates.at(-1);
    const defaultStart = !startDate && !endDate && latest
      ? new Date(Date.parse(latest) - 59 * 86400000).toISOString().slice(0, 10)
      : null;
    return dates.filter((date) => !defaultStart || date >= defaultStart).map((date) => {
      const day = days.get(date)!;
      const margin = day.revenue - day.crews.size * dailyExpenseRate;
      return { name: date, margin, fill: margin >= 0 ? '#10b981' : '#f43f5e' };
    });
  }, [invoices, dailyExpenseRate, startDate, endDate]);

  const formatYAxis = (tick: number) => {
    return '$' + Math.round(tick / 1000) + 'k';
  };

  return (
    React.createElement(motion.div, {
      initial: { opacity: 0, y: 15 },
      animate: { opacity: 1, y: 0 },
      transition: { duration: 0.4 },
      whileHover: { y: -2, boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.05), 0 8px 10px -6px rgba(0, 0, 0, 0.05)' },
      className: 'bg-white p-6 rounded-xl shadow-sm border border-slate-200 min-h-[400px] transition-shadow duration-300'
    },
      React.createElement('div', { className: 'flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4' },
        React.createElement('div', null,
          React.createElement('h2', { className: 'text-lg font-bold text-slate-800' }, 'Profit margin over time'),
          React.createElement('p', { className: 'text-xs text-slate-400 mt-0.5 max-w-xl' }, 'Profit margin by Coupa invoice creation date.')
        ),
        // Custom Legend
        React.createElement('div', { className: 'flex flex-wrap items-center gap-3.5 bg-slate-50 border border-slate-100 rounded-lg p-2 px-3 self-start md:self-auto' },
          React.createElement('div', { className: 'flex items-center gap-1.5 text-[11px] font-semibold text-slate-500' },
            React.createElement('span', { className: 'w-2.5 h-1 bg-emerald-500 rounded' }),
            React.createElement('span', null, 'Positive Margin')
          ),
          React.createElement('div', { className: 'flex items-center gap-1.5 text-[11px] font-semibold text-slate-500' },
            React.createElement('span', { className: 'w-2.5 h-1 bg-rose-500 rounded' }),
            React.createElement('span', null, 'Negative Margin')
          )
        )
      ),
      React.createElement('div', { className: 'h-72 mt-2' },
        React.createElement(ResponsiveContainer, { width: '100%', height: '100%' } as any,
          React.createElement(BarChart, { data: data, margin: { top: 10, right: 10, left: -10, bottom: 5 } },
            React.createElement(CartesianGrid, { strokeDasharray: '3 3', stroke: '#f1f5f9', vertical: false }),
            React.createElement(XAxis, { dataKey: 'name', stroke: '#94a3b8', style: { fontSize: 9, fontWeight: 500 } }),
            React.createElement(YAxis, { tickFormatter: formatYAxis, stroke: '#94a3b8', style: { fontSize: 11, fontWeight: 500 } }),
            React.createElement(Tooltip, { content: React.createElement(CustomTooltip), wrapperStyle: { zIndex: 100 } }),
            React.createElement(ReferenceLine, { y: 0, stroke: '#cbd5e1', strokeWidth: 1.5 }),
            React.createElement(Bar, { dataKey: 'margin', radius: 2 })
          )
        )
      )
    )
  );
};
