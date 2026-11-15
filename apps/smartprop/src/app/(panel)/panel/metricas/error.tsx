"use client";

import { MetricsError } from "@/modules/metric/components/metrics-error";

export default function MetricsPageError({ reset }: { error: Error; reset: () => void }) {
  return <MetricsError reset={reset} />;
}
