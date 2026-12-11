import Loading from '../common/Loading';
import Plot from 'react-plotly.js';
import React, { useState, useMemo, useImperativeHandle, useEffect, useRef } from 'react';
import { ItemContainer } from './ItemContainer';
import { itemNameToSlug } from './utils';
import {
  chartDataFromInsightData,
  extractInputDependenciesFromProps,
  processInputRefsInProps,
} from '../../models/Insight';
import useStore from '../../stores/store';
import { useShallow } from 'zustand/react/shallow';
import { useDashboardTheme } from '../../theme/DashboardThemeContext';
import { seriesColorway } from '../../theme/seriesColors';
import { ACTIVE_RUN_STATES } from '../../stores/runStore';
import ChartNotice from './ChartNotice';

const Chart = React.forwardRef(({ chart, projectId, itemWidth, height, width, shouldLoad = true, hideToolbar = false, plotlyConfig, onRelayout, seriesOrder }, ref) => {
  const [isLoading, setIsLoading] = useState(true);
  // Plotly rejects the plot promise with 'Map error.' when a basemap style,
  // its glyphs or its tiles cannot be fetched. Without this the user gets a
  // grey rectangle and no reason — and the default theme sets a
  // `carto-positron` basemap, so it is the common case offline, not an edge.
  // Tiles are a world basemap; they are never going to be bundled.
  const [basemapFailed, setBasemapFailed] = useState(false);
  const [drawError, setDrawError] = useState(null);

  const chartInsightNames = useMemo(() => {
    if (!chart.insights?.length) return [];
    return chart.insights.map(insight => insight.name);
  }, [chart.insights]);

  const inputs = useStore(
    useShallow(state => {
      if (!chartInsightNames.length) return {};

      const result = {};
      for (const insightName of chartInsightNames) {
        const insight = state.insightJobs[insightName];
        if (insight?.inputDependencies) {
          for (const inputName of insight.inputDependencies) {
            if (state.inputJobs[inputName]) {
              result[inputName] = state.inputJobs[inputName];
            }
          }
        }
      }
      return result;
    })
  );

  const layoutInputNames = useMemo(
    () => (chart.layout ? extractInputDependenciesFromProps({ layout: chart.layout }) : []),
    [chart.layout]
  );

  const layoutInputs = useStore(
    useShallow(state => {
      const result = {};
      for (const inputName of layoutInputNames) {
        if (state.inputJobs?.[inputName]) result[inputName] = state.inputJobs[inputName];
      }
      return result;
    })
  );

  useImperativeHandle(
    ref,
    () => ({
      isLoading,
    }),
    [isLoading]
  );

  const hasInsights = chart.insights && chart.insights.length > 0;

  const insightsData = useStore(
    useShallow(state => {
      if (!chartInsightNames.length) return {};
      const data = {};
      for (const name of chartInsightNames) {
        if (state.insightJobs[name]) data[name] = state.insightJobs[name];
      }
      return data;
    })
  );

  // Chart type from the LIVE authored config, so a config-only edit (bar→scatter)
  // that skipped the runner renders immediately instead of showing the artifact's
  // stale type (VIS-1023). Keyed by name, shallow-compared so it only re-renders
  // when a type actually changes; empty in views that don't load insight configs,
  // where chartDataFromInsightData falls back to the artifact type.
  const insightTypeOverrides = useStore(
    useShallow(state => {
      if (!chartInsightNames.length) return {};
      const overrides = {};
      for (const name of chartInsightNames) {
        const config = state.insights?.find(i => i.name === name)?.config;
        const type = config?.props?.type ?? config?.type;
        if (type) overrides[name] = type;
      }
      return overrides;
    })
  );

  // The live authored props, for the presentation-only edits that skip a run
  // (VIS-1518). The selector returns the store's own objects, so the shallow
  // compare stays stable between renders.
  const insightLiveProps = useStore(
    useShallow(state => {
      if (!chartInsightNames.length) return {};
      const props = {};
      for (const name of chartInsightNames) {
        const live = state.insights?.find(i => i.name === name)?.config?.props;
        if (live) props[name] = live;
      }
      return props;
    })
  );

  const missingInsightNames = useMemo(
    () => chartInsightNames.filter(name => insightsData[name]?.missing),
    [chartInsightNames, insightsData]
  );

  const loadError = useMemo(
    () => chartInsightNames.map(name => insightsData[name]?.loadError).find(Boolean) || null,
    [chartInsightNames, insightsData]
  );

  const hasAllInsightData = useMemo(() => {
    if (!chartInsightNames.length) return true;
    return chartInsightNames.every(
      name =>
        insightsData[name]?.missing ||
        insightsData[name]?.loadError ||
        (insightsData[name]?.data !== undefined &&
          insightsData[name]?.data !== null &&
          !insightsData[name]?.pendingInputs?.length)
    );
  }, [chartInsightNames, insightsData]);

  // A missing insight may be the one a queued or running run is building.
  const isRunActive = useStore(state => ACTIVE_RUN_STATES.includes(state.latestRun?.state));

  // A query that fails in the browser (DuckDB-WASM) still resolves the insight,
  // with `data: []` and an `error`. Without this the chart drew empty axes and
  // the error went only to the console.
  const queryErrors = useMemo(
    () => chartInsightNames.map(name => insightsData[name]?.error).filter(Boolean),
    [chartInsightNames, insightsData]
  );

  // Every insight ran its query and none returned a row. A static insight
  // (no query) draws from its props alone, so it never counts as empty.
  const isEmptyResult = useMemo(
    () =>
      chartInsightNames.length > 0 &&
      chartInsightNames.every(name => {
        const insight = insightsData[name];
        return insight?.query && Array.isArray(insight.data) && insight.data.length === 0;
      }),
    [chartInsightNames, insightsData]
  );

  const isInsightsWaiting =
    hasInsights && (!hasAllInsightData || (missingInsightNames.length > 0 && isRunActive));
  const isDataLoading = !shouldLoad || isInsightsWaiting;
  const showMissingNotice = !isDataLoading && missingInsightNames.length > 0;
  const showLoadErrorNotice = !isDataLoading && !showMissingNotice && !!loadError;
  const showEmptyNotice =
    !isDataLoading &&
    !showMissingNotice &&
    !showLoadErrorNotice &&
    queryErrors.length === 0 &&
    isEmptyResult;
  const showNotice = showMissingNotice || showLoadErrorNotice || showEmptyNotice;

  const selectedPlotData = useMemo(() => {
    const data = [];

    if (hasInsights && insightsData) {
      const insightNames = chart.insights.map(i => i.name);
      const insightData = chartDataFromInsightData(
        insightsData,
        inputs,
        insightTypeOverrides,
        insightLiveProps
      );
      data.push(
        ...insightData.filter(insight => insightNames.includes(insight.insightName))
      );
    }

    return data;
  }, [insightsData, chart.insights, hasInsights, inputs, insightTypeOverrides, insightLiveProps]);

  const { plotlyTemplateFor } = useDashboardTheme();

  const layoutRef = useMemo(() => {
    const l = structuredClone(processInputRefsInProps(chart.layout || {}, layoutInputs));

    if (!l.template) {
      l.template = plotlyTemplateFor(selectedPlotData);
    }

    if (!l.colorway) {
      const colorway = seriesColorway(selectedPlotData, seriesOrder, l.template.layout?.colorway);
      if (colorway) l.colorway = colorway;
    }

    if (!l.legend) {
      l.legend = { orientation: 'h', y: -0.2, x: 0 };
    }

    if (!l.uirevision) {
      l.uirevision = chart.name;
    }

    if (hideToolbar && !l.autosize) {
      l.autosize = true;
    }

    return l;
  }, [
    chart.layout,
    layoutInputs,
    chart.name,
    hideToolbar,
    plotlyTemplateFor,
    selectedPlotData,
    seriesOrder,
  ]);

  const plotLayout = useMemo(() => {
    const layout = { ...layoutRef };
    // `autosize` means "fill the container": Plotly's resize handler measures
    // the node and owns width/height, discarding any explicit values. Setting
    // them anyway is not merely redundant — it hands Plotly two authorities, so
    // a re-render can paint at the fixed size before autosize strips it back.
    // Honour whichever the caller actually asked for rather than both.
    //
    // The dimensions can arrive from EITHER side — the `height`/`width` props
    // (the dashboard's slot) or the chart's own authored `layout` — and until
    // this branch stripped the second source, only the prop side was guarded.
    // A config that carries `width`/`height` (e.g. integration's `surface-chart`:
    // `{autosize: false, width: 500, height: 500}`) therefore reached Plotly as
    // `{autosize: true, width: 500, height: 500}` once `hideToolbar` above
    // forced autosize on, and Plotly resolves that contradiction in favour of
    // the explicit values, silently: `initialAutoSize = (!width || !height) &&
    // autosize` is false (plots.js), `plotAutoSize` only moves a dimension when
    // `!layout.width` / `!layout.height`, and `Plots.resize` early-returns
    // outright when `layout.width && layout.height`. So the chart stayed at its
    // authored 500x500 in a preview pane of any other size AND ignored every
    // resize sent to it. Exactly one authority reaches Plotly.
    if (layout.autosize) {
      delete layout.width;
      delete layout.height;
    } else {
      if (height !== undefined) layout.height = height;
      if (width !== undefined) layout.width = width;
    }
    return layout;
  }, [layoutRef, height, width]);

  const plotConfig = useMemo(
    () => plotlyConfig || { displayModeBar: false, responsive: true },
    [plotlyConfig]
  );

  // M28 — make a CONTAINER resize reach Plotly.
  //
  // Plotly only ever re-measures its node when something tells it to, and the
  // only thing that ever does is a window `resize` event: react-plotly.js's
  // `useResizeHandler` (below) installs a window listener, and plotly.js
  // itself contains no ResizeObserver at all (upstream plotly.js#3984/#7059,
  // react-plotly.js#41/#64). So a pane that changes size while the WINDOW does
  // not — a rail drag, a collapsed editor, a banner appearing above the plot —
  // leaves the figure drawn at its last measured size. Measured before this
  // fix: dragging the workspace right rail took the chart pane from 454px to
  // 354px wide while Plotly's own resolved width moved 452 → 442, i.e. 88px
  // stale.
  //
  // Observing the container and re-firing that same window event adds a
  // TRIGGER for the sizing authority that already exists; it never introduces
  // a second one (#634 — "don't give Plotly two sizing authorities"). The
  // corollary is the `plotlyOwnsSizing` gate: when the layout carries explicit
  // width AND height, the CALLER owns the dimensions, and re-measuring the
  // container would be exactly the second authority #634 removed — so we don't
  // observe at all. (This is also why the dashboard is untouched: it passes
  // both dimensions.)
  //
  // The gate is plotly's OWN predicate, not a paraphrase of it. plots.js
  // decides whether it is sizing itself in three places and all three test the
  // dimensions, never the `autosize` key alone:
  //   supplyLayoutGlobalDefaults: `coerce('autosize', !(layoutIn.width && layoutIn.height))`
  //   plotAutoSize:               `!layout.width` / `!layout.height`
  //   Plots.resize:               early-returns when `layout.width && layout.height`
  // Gating on `!!layout.autosize` instead got BOTH sides wrong. It said yes to
  // a chart Plotly refuses to resize (a config carrying width+height, whose
  // forced `autosize: true` plotly discards — an observer whose every dispatch
  // is a no-op that still wakes every window-resize listener in the app), and
  // it said no to charts Plotly autosizes IMPLICITLY, which is any layout
  // missing either dimension — the `autosize` key need never appear.
  //
  // Cost of using the window event rather than reaching into react-plotly.js
  // for the private per-plot handler: it wakes every other window-resize
  // listener on the page. That is the same trade CenterPanel.jsx and
  // ExplorerInputsToolbar.jsx already make for their own divider/toolbar
  // reflows, it is bounded to autosize charts, it is coalesced to one dispatch
  // per animation frame below, and it depends on no library internals.
  const containerRef = useRef(null);
  const plotlyOwnsSizing = !(plotLayout.width && plotLayout.height);
  useEffect(() => {
    if (!plotlyOwnsSizing || isDataLoading) return undefined;
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;

    let frame = null;
    const observer = new ResizeObserver(entries => {
      // A zero box means the pane is hidden (display:none) or detached;
      // Plotly rejects a resize on a non-displayed div, so skip it.
      const rect = entries[0]?.contentRect;
      if (rect && rect.width === 0 && rect.height === 0) return;
      // A drag emits an entry per frame — coalesce them into one dispatch.
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        window.dispatchEvent(new Event('resize'));
      });
    });
    observer.observe(node);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [plotlyOwnsSizing, isDataLoading]);

  useEffect(() => {
    if (showNotice) setIsLoading(false);
  }, [showNotice]);

  if (isDataLoading) {
    return <Loading text={chart.name} width={itemWidth} />;
  }

  if (showNotice) {
    return (
      <ItemContainer
        className={hideToolbar ? 'h-full' : ''}
        id={itemNameToSlug(chart.name)}
      >
        <ChartNotice
          chartName={chart.name}
          chartTitle={
            typeof chart.layout?.title === 'string' ? chart.layout.title : chart.layout?.title?.text
          }
          missingInsightNames={showMissingNotice ? missingInsightNames : []}
          loadError={showLoadErrorNotice ? loadError : null}
        />
      </ItemContainer>
    );
  }

  return (
    <ItemContainer
      ref={containerRef}
      className={hideToolbar ? 'h-full' : ''}
      id={itemNameToSlug(chart.name)}
    >
      {queryErrors.length > 0 && (
        <div
          role="alert"
          data-testid={`chart_error_${chart.name}`}
          className="absolute inset-x-3 top-10 z-10 rounded-md border border-red-500/60 bg-(--vt-surface) px-3 py-2 text-xs text-(--vt-text) shadow-sm"
        >
          <p className="font-semibold text-red-500">This chart's query failed</p>
          <p className="mt-1 font-mono break-words line-clamp-4">
            {queryErrors[0].split('\n')[0]}
          </p>
        </div>
      )}
      {drawError && (
        <div
          role="alert"
          data-testid={`chart_draw_error_${chart.name}`}
          className="absolute inset-x-3 top-10 z-10 rounded-md border border-red-500/60 bg-(--vt-surface) px-3 py-2 text-xs text-(--vt-text) shadow-sm"
        >
          <p className="font-semibold text-red-500">This chart could not be drawn</p>
          <p className="mt-1 font-mono break-words line-clamp-4">{drawError}</p>
        </div>
      )}
      {basemapFailed && (
        <div
          role="alert"
          data-testid={`chart_basemap_error_${chart.name}`}
          className="absolute inset-x-3 top-10 z-10 rounded-md border border-amber-500/60 bg-(--vt-surface) px-3 py-2 text-xs text-(--vt-text) shadow-sm"
        >
          <p className="font-semibold text-amber-600">Map background unavailable</p>
          <p className="mt-1">
            Map tiles are fetched from the network and are not part of your Visivo install. The
            chart's data is plotted, but without its basemap.
          </p>
        </div>
      )}
      <Plot
        key={`chart_${chart.name}`}
        data-testid={`chart_${chart.name}`}
        data={selectedPlotData}
        layout={plotLayout}
        useResizeHandler={true}
        config={plotConfig}
        style={{ width: '100%', height: '100%' }}
        onAfterPlot={() => {
          setIsLoading(false);
          setBasemapFailed(false);
          setDrawError(null);
        }}
        onError={error => {
          const message = String(error?.message ?? error);
          if (message.includes('Map error')) setBasemapFailed(true);
          else setDrawError(message.split('\n')[0]);
        }}
        onRelayout={onRelayout}
      />
    </ItemContainer>
  );
});

export default Chart;
