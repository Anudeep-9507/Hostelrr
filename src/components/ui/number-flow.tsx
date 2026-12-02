import { useEffect, useRef, useState } from "react";
import NumberFlow, { continuous } from "@number-flow/react";
import type { Value } from "@number-flow/react";

interface CurrencyNumberFlowProps {
  value: Value;
  className?: string;
  trend?: number;
}

export function CurrencyNumberFlow({
  value,
  className,
  trend = 1,
}: CurrencyNumberFlowProps) {
  const [displayValue, setDisplayValue] = useState<Value>(0);
  const frameRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    frameRef.current = requestAnimationFrame(() => setDisplayValue(value));
    return () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
    };
  }, [value]);

  return (
    <NumberFlow
      value={displayValue}
      prefix="₹"
      locales="en-IN"
      format={{ maximumFractionDigits: 0 }}
      trend={trend}
      animated
      respectMotionPreference={false}
      plugins={[continuous]}
      transformTiming={{ duration: 450, easing: 'ease-out' }}
      spinTiming={{ duration: 500, easing: 'ease-out' }}
      opacityTiming={{ duration: 220, easing: 'ease-out' }}
      className={`${className || ''} tabular-nums`}
    />
  );
}

