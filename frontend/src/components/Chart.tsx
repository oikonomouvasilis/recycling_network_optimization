import * as echarts from "echarts";
import { useEffect, useRef } from "react";

/** Thin wrapper around an ECharts instance. */
export function Chart({ option, height = 280 }: { option: echarts.EChartsOption; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const c = echarts.init(box.current);
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(box.current);
    return () => { ro.disconnect(); c.dispose(); chart.current = null; };
  }, []);

  useEffect(() => { chart.current?.setOption(option, true); }, [option]);

  return <div ref={box} style={{ height, width: "100%" }} />;
}
