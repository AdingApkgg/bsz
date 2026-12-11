import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
} from "chart.js";
import { useEffect, useRef } from "react";

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
);

type Props = {
  config: ChartConfiguration;
  /** CSS height of the chart box; charts are `responsive` + `maintainAspectRatio: false`. */
  height?: number;
  className?: string;
  "aria-label"?: string;
};

// Minimal chart.js binding: the chart is rebuilt when type or options change
// (theme switch) and only receives new data otherwise.
export function ChartCanvas({ config, height = 280, className, "aria-label": ariaLabel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const chart = new Chart(canvas, config);
    chartRef.current = chart;
    return () => {
      chart.destroy();
      chartRef.current = null;
    };
  }, [config.type, config.options]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.data === config.data) return;
    chart.data = config.data;
    chart.update();
  }, [config.data]);

  return (
    <div className={className} style={{ height }}>
      <canvas ref={canvasRef} role="img" aria-label={ariaLabel} />
    </div>
  );
}
