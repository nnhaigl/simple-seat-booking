export function renderServiceMetrics(serviceName: string) {
  const memory = process.memoryUsage();
  const labels = `{service="${serviceName}"}`;

  return [
    "# HELP app_process_uptime_seconds Process uptime in seconds.",
    "# TYPE app_process_uptime_seconds gauge",
    `app_process_uptime_seconds${labels} ${Math.round(process.uptime())}`,
    "# HELP app_process_memory_rss_bytes Resident set size in bytes.",
    "# TYPE app_process_memory_rss_bytes gauge",
    `app_process_memory_rss_bytes${labels} ${memory.rss}`,
    "# HELP app_process_memory_heap_used_bytes Heap used in bytes.",
    "# TYPE app_process_memory_heap_used_bytes gauge",
    `app_process_memory_heap_used_bytes${labels} ${memory.heapUsed}`,
    "",
  ].join("\n");
}
