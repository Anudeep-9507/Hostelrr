import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';

// Per-tone accents derived from each card's border color (same hues, just more depth)
const KPI_TONES: Record<string, { glow: string; hoverBorder: string }> = {
  gray: { glow: "bg-gray-300/50", hoverBorder: "hover:border-gray-400" },
  green: { glow: "bg-green-300/30", hoverBorder: "hover:border-green-400" },
  blue: { glow: "bg-blue-300/30", hoverBorder: "hover:border-blue-400" },
  red: { glow: "bg-red-300/30", hoverBorder: "hover:border-red-400" },
  orange: { glow: "bg-orange-300/30", hoverBorder: "hover:border-orange-400" },
  emerald: { glow: "bg-emerald-300/30", hoverBorder: "hover:border-emerald-400" },
};

function getKpiTone(cardBg: string) {
  const match = cardBg.match(/border-([a-z]+)-\d/);
  return match ? KPI_TONES[match[1]] : undefined;
}

type KpiCardProps = {
  title: ReactNode;
  value: ReactNode;
  icon: ComponentType<{ className?: string }>;
  trend?: ReactNode;
  className?: string;
  cardBg?: string;
  onClick?: () => void;
  trendColor?: string;
  style?: CSSProperties;
};

export default function KpiCard({ title, value, icon: Icon, trend, className, cardBg = "bg-white", onClick, trendColor, style }: KpiCardProps) {
  const tone = getKpiTone(cardBg);
  return (
    <div
      onClick={onClick}
      style={style}
      className={cn(
        "group rounded-[1.35rem] p-3.5 sm:p-4 md:p-5 border-[1.5px] shadow-[0_8px_24px_rgb(15_23_42/4%)] flex flex-col justify-between h-full min-h-[108px] sm:min-h-[120px] md:min-h-[140px] transition-all relative overflow-hidden min-w-0",
        cardBg,
        !cardBg.includes('border-') && "border-gray-200",
        tone?.hoverBorder,
        onClick ? "cursor-pointer hover:shadow-[0_16px_32px_rgb(15_23_42/8%)] hover:scale-[1.02] active:scale-[0.98]" : ""
      )}
    >
      {tone && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full blur-2xl",
            tone.glow
          )}
        />
      )}
      <div className="flex justify-between items-start gap-3 relative z-10 mb-2">
        <div className="flex min-w-0 flex-col">
          <span className="text-gray-600 font-semibold text-[11px] sm:text-sm leading-tight pr-2">{title}</span>
          {trend && (
            <div className={cn("text-[10px] sm:text-xs font-medium mt-1 min-w-0 leading-snug", trendColor || "text-gray-500")}>
              {trend}
            </div>
          )}
        </div>
        <div className={cn("p-2 sm:p-2.5 rounded-xl shrink-0 bg-white/70 ring-1 ring-black/5 shadow-sm transition-all duration-200 group-hover:shadow-md", className)}>
          <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
        </div>
      </div>
      <div className="mt-auto w-full relative z-10">
        <h3 className="text-xl sm:text-2xl md:text-[30px] font-bold text-gray-900 tracking-tight tabular-nums leading-tight md:leading-none mb-1 break-words">{value}</h3>
      </div>
      {onClick && (
        <ChevronRight
          aria-hidden="true"
          className="hidden md:block absolute bottom-3 right-3 h-4 w-4 text-gray-400 opacity-0 -translate-x-1 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100"
        />
      )}
    </div>
  );
}
