"use client";

import { MetricsError } from "@/modules/metric/components/metrics-error";

export default function HomeError({ reset }: { error: Error; reset: () => void }) {
  return <MetricsError reset={reset} />;
}
