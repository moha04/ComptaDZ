
import React from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { JournalEntry, Language } from '../types';
import { tr } from '../utils/i18n';

interface Props {
  entries: JournalEntry[];
  lang?: Language;
}

export const CashFlowChart: React.FC<Props> = ({ entries, lang = 'fr' as Language }) => {
  // Aggregate data by date
  // Class 5 accounts (512 Bank, 53 Cash) movement
  const dailyData: Record<string, { date: string; inflow: number; outflow: number }> = {};

  entries.forEach(entry => {
    const date = entry.date;
    if (!dailyData[date]) dailyData[date] = { date, inflow: 0, outflow: 0 };
    
    entry.lines.forEach(line => {
      if (line.accountCode.startsWith('5')) {
        dailyData[date].inflow += line.debit;
        dailyData[date].outflow += line.credit;
      }
    });
  });

  const data = Object.values(dailyData).sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="colorInflow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.1}/>
              <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
            </linearGradient>
            <linearGradient id="colorOutflow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#ef4444" stopOpacity={0.1}/>
              <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
          <XAxis dataKey="date" hide />
          <YAxis hide />
          <Tooltip 
            contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
          />
          <Area 
            type="monotone" 
            dataKey="inflow" 
            stroke="#10b981" 
            fillOpacity={1} 
            fill="url(#colorInflow)" 
            strokeWidth={3}
            name={tr(lang, 'Entrées (DZD)', 'التدفقات الداخلة (دج)', 'Inflows (DZD)')}
          />
          <Area 
            type="monotone" 
            dataKey="outflow" 
            stroke="#ef4444" 
            fillOpacity={1} 
            fill="url(#colorOutflow)" 
            strokeWidth={3}
            name={tr(lang, 'Sorties (DZD)', 'التدفقات الخارجة (دج)', 'Outflows (DZD)')}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};
