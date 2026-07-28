'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

/**
 * Monthly leave availment, stacked by type.
 *
 * Colour carries identity, so a type keeps its hue whatever the filter does — a
 * reader who has learned that casual leave is blue is misled the moment
 * filtering repaints the survivors. The order below is fixed and never cycled;
 * a type outside it folds into "Other" in neutral grey rather than being handed
 * a generated ninth hue nobody could distinguish.
 *
 * The palette is the validated default: both modes pass the lightness band, the
 * chroma floor, adjacent-pair colour-vision separation and the normal-vision
 * floor. Three of the light steps sit under 3:1 against the surface, which
 * obliges the table beneath the chart — that table is not decoration, it is the
 * relief that makes this legible without colour.
 */
const SERIES: { code: string; label: string }[] = [
  { code: 'CL', label: 'Casual' },
  { code: 'SL', label: 'Sick' },
  { code: 'EL', label: 'Earned' },
  { code: 'AL', label: 'Academic' },
  { code: 'OD', label: 'On duty' },
  { code: 'LWP', label: 'Loss of pay' },
  { code: 'COFF', label: 'Comp off' },
  { code: 'SV', label: 'Summer vacation' },
];

export interface TrendRow {
  readonly month: string;
  readonly byType: Readonly<Record<string, number>>;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function label(month: string): string {
  const [year, index] = month.split('-');
  return `${MONTH_NAMES[Number(index) - 1] ?? month} ${(year ?? '').slice(2)}`;
}

export function TrendChart({ rows }: { rows: readonly TrendRow[] }) {
  const present = SERIES.filter((series) => rows.some((row) => (row.byType[series.code] ?? 0) > 0));
  const known = new Set(present.map((series) => series.code));

  const data = rows.map((row) => {
    const other = Object.entries(row.byType)
      .filter(([code]) => !known.has(code))
      .reduce((sum, [, days]) => sum + days, 0);

    return {
      month: label(row.month),
      ...Object.fromEntries(present.map((series) => [series.code, row.byType[series.code] ?? 0])),
      ...(other > 0 ? { OTHER: Math.round(other * 10) / 10 } : {}),
    };
  });

  const hasOther = data.some((row) => 'OTHER' in row);

  return (
    <div className="viz-root">
      <style>{`
        .viz-root {
          --surface-1: #fcfcfb;
          --text-secondary: #57534e;
          --grid: #e7e5e4;
          --series-1: #2a78d6;
          --series-2: #eb6834;
          --series-3: #1baf7a;
          --series-4: #eda100;
          --series-5: #e87ba4;
          --series-6: #008300;
          --series-7: #4a3aa7;
          --series-8: #e34948;
          --series-other: #a8a29e;
        }
        @media (prefers-color-scheme: dark) {
          :root:where(:not([data-theme='light'])) .viz-root {
            --surface-1: #1a1a19;
            --text-secondary: #c3c2b7;
            --grid: #3f3f3a;
            --series-1: #3987e5;
            --series-2: #d95926;
            --series-3: #199e70;
            --series-4: #c98500;
            --series-5: #d55181;
            --series-6: #008300;
            --series-7: #9085e9;
            --series-8: #e66767;
            --series-other: #78716c;
          }
        }
        :root[data-theme='dark'] .viz-root {
          --surface-1: #1a1a19;
          --text-secondary: #c3c2b7;
          --grid: #3f3f3a;
          --series-1: #3987e5;
          --series-2: #d95926;
          --series-3: #199e70;
          --series-4: #c98500;
          --series-5: #d55181;
          --series-6: #008300;
          --series-7: #9085e9;
          --series-8: #e66767;
          --series-other: #78716c;
        }
      `}</style>

      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          {/* Recessive: horizontal rules only, no vertical clutter. */}
          <CartesianGrid stroke="var(--grid)" strokeDasharray="0" vertical={false} />
          <XAxis
            dataKey="month"
            tickLine={false}
            axisLine={{ stroke: 'var(--grid)' }}
            tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
            label={undefined}
          />
          <Tooltip
            cursor={{ fill: 'var(--grid)', opacity: 0.4 }}
            contentStyle={{
              background: 'var(--surface-1)',
              border: '1px solid var(--grid)',
              borderRadius: 8,
              fontSize: 12,
            }}
            labelStyle={{ color: 'var(--text-secondary)' }}
            formatter={(value, name) => [`${String(value ?? 0)} days`, String(name ?? '')]}
          />
          <Legend
            wrapperStyle={{ fontSize: 12, color: 'var(--text-secondary)', paddingTop: 8 }}
            iconType="circle"
            iconSize={8}
          />

          {present.map((series, index) => (
            <Bar
              key={series.code}
              dataKey={series.code}
              name={series.label}
              stackId="leave"
              fill={`var(--series-${String(index + 1)})`}
              /* A 2px surface gap between segments, so touching fills stay
                 separable for a reader who cannot tell the two hues apart. */
              stroke="var(--surface-1)"
              strokeWidth={2}
              maxBarSize={44}
            />
          ))}
          {hasOther && (
            <Bar
              dataKey="OTHER"
              name="Other"
              stackId="leave"
              fill="var(--series-other)"
              stroke="var(--surface-1)"
              strokeWidth={2}
              maxBarSize={44}
              radius={[4, 4, 0, 0]}
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
