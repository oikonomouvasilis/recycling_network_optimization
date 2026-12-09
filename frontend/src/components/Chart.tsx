import { Button, Group } from "@mantine/core";
import * as echarts from "echarts";
import { useEffect, useRef } from "react";

export function download(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Render the option once more off screen and save it (PNG at 3x for print, or SVG). */
function save(option: echarts.EChartsOption, width: number, height: number, type: "png" | "svg", name: string) {
  const div = document.createElement("div");
  Object.assign(div.style, { width: `${width}px`, height: `${height}px`, position: "fixed", left: "-10000px", top: "0" });
  document.body.appendChild(div);
  const c = echarts.init(div, undefined, { renderer: type === "svg" ? "svg" : "canvas", width, height });
  c.setOption({ ...option, animation: false }, true);
  const url = type === "svg" ? c.getDataURL({ type: "svg" }) : c.getDataURL({ type: "png", pixelRatio: 3, backgroundColor: "#fff" });
  download(url, `${name}.${type}`);
  c.dispose();
  div.remove();
}

/** Thin wrapper around an ECharts instance; with `name`, PNG and SVG export buttons. */
export function Chart({ option, height = 280, name }: { option: echarts.EChartsOption; height?: number; name?: string }) {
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

  return (
    <div>
      <div ref={box} style={{ height, width: "100%" }} />
      {name && (
        <Group gap={4} justify="flex-end">
          {(["png", "svg"] as const).map((t) => (
            <Button key={t} size="compact-xs" variant="subtle"
                    onClick={() => save(option, box.current?.clientWidth || 800, height, t, name)}>{t.toUpperCase()}</Button>
          ))}
        </Group>
      )}
    </div>
  );
}
