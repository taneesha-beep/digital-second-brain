import React, { useEffect, useRef, useState, useCallback } from 'react';
import cytoscape from 'cytoscape';
import api from '../../api/axiosInstance';

// ─── Cytoscape stylesheet ─────────────────────────────────────────────────────

const CY_STYLE = [
  {
    selector: 'node.note-node',
    style: {
      'width': 80,
      'height': 80,
      'background-color': '#6366f1',
      'border-width': 3,
      'border-color': '#818cf8',
      'label': 'data(label)',
      'color': '#fff',
      'font-size': 12,
      'font-weight': 'bold',
      'font-family': 'ui-sans-serif, system-ui, sans-serif',
      'text-valign': 'center',
      'text-halign': 'center',
      'text-wrap': 'wrap',
      'text-max-width': 72,
      'shadow-blur': 18,
      'shadow-color': '#6366f1',
      'shadow-opacity': 0.45,
      'shadow-offset-x': 0,
      'shadow-offset-y': 0,
    }
  },
  {
    selector: 'node.keyword-node',
    style: {
      'width': 'data(size)',
      'height': 'data(size)',
      'background-color': '#10b981',
      'border-width': 2,
      'border-color': '#34d399',
      // Label sits BELOW the circle — never overflows
      'label': 'data(label)',
      'color': '#1e293b',
      'font-size': 11,
      'font-weight': '600',
      'font-family': 'ui-sans-serif, system-ui, sans-serif',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 6,
      'text-wrap': 'none',        // single line, no wrapping
      'cursor': 'pointer',
    }
  },
  {
    selector: 'node.keyword-node.expanded',
    style: {
      'border-style': 'dashed',
      'border-color': '#fbbf24',
      'border-width': 3,
    }
  },
  {
    selector: 'node.sub-node',
    style: {
      'width': 28,
      'height': 28,
      'background-color': '#64748b',
      'border-width': 1.5,
      'border-color': '#94a3b8',
      'label': 'data(label)',
      'color': '#334155',
      'font-size': 10,
      'font-family': 'ui-sans-serif, system-ui, sans-serif',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 5,
      'text-wrap': 'none',
    }
  },
  {
    selector: 'node.tag-node',
    style: {
      'width': 28,
      'height': 28,
      'background-color': '#f59e0b',
      'border-width': 1.5,
      'border-color': '#fcd34d',
      'label': 'data(label)',
      'color': '#78350f',
      'font-size': 10,
      'font-family': 'ui-sans-serif, system-ui, sans-serif',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 5,
      'text-wrap': 'none',
    }
  },
  {
    selector: 'edge.keyword-edge',
    style: {
      'width': 2,
      'line-color': '#a5b4fc',
      'curve-style': 'bezier',
      'target-arrow-shape': 'triangle',
      'target-arrow-color': '#a5b4fc',
      'arrow-scale': 0.7,
      'opacity': 0.7,
    }
  },
  {
    selector: 'edge.sub-edge',
    style: {
      'width': 1.2,
      'line-color': '#94a3b8',
      'line-style': 'dashed',
      'curve-style': 'bezier',
      'target-arrow-shape': 'triangle',
      'target-arrow-color': '#94a3b8',
      'arrow-scale': 0.6,
      'opacity': 0.5,
    }
  },
  {
    selector: 'edge.tag-edge',
    style: {
      'width': 1.5,
      'line-color': '#fde68a',
      'curve-style': 'bezier',
      'opacity': 0.6,
    }
  },
  {
    selector: 'node:active',
    style: { 'overlay-opacity': 0.12 }
  },
];

/*
 * ONE padding value for every fit in this component. It was written out at
 * three call sites, and the layout below used its own `padding: 50` on top,
 * which is how two different fits came to disagree about the same graph.
 */
const FIT_PADDING = 40;

// Used ONCE on initial load — never re-run after expanding
function getInitialLayout(nodeCount) {
  return {
    name: 'breadthfirst',
    directed: true,
    roots: '#root',
    padding: 50,
    spacingFactor: nodeCount > 15 ? 1.5 : 2.0,
    animate: true,
    animationDuration: 400,
    animationEasing: 'ease-out-cubic',
    /*
     * THE LAYOUT DOES NOT FIT. `runInitialLayout` does, on `layoutstop`.
     *
     * With `fit: true` there were two fitters for one graph and no defined
     * winner: breadthfirst fits at the END of its 400ms animation, while the
     * ResizeObserver below fits 150ms after the container resizes, and the
     * container's `display: none` -> `block` switch when data arrives IS such
     * a resize. Whichever landed last won, so the settled zoom depended on how
     * the graph was reached. Measured at 375x812 on the same 16-node graph:
     * reached by clicking a second note, 0.1238; reached on a fresh load,
     * 0.1643. Both show everything at that size, but they are not the same
     * picture, and on a flat-row layout the layout's own fit was measured
     * clipping 2 of 13 nodes where cy.fit() clipped none.
     *
     * cy.fit() is the one to keep: breadthfirst's fit works from node extents,
     * while cy.fit() uses renderedBoundingBox, which includes the label boxes
     * — and in this stylesheet most labels sit BELOW their node
     * (`text-valign: bottom`), so they are exactly what overflows.
     */
    fit: false,
    avoidOverlap: true,
    nodeDimensionsIncludeLabels: true,
  };
}

/**
 * Run the initial layout and fit it, in that order, from one place.
 *
 * `layoutstop` fires after breadthfirst's animation finishes, so the fit lands
 * on final positions rather than racing them. Both callers go through here;
 * neither should call cy.fit() itself.
 */
function runInitialLayout(cy) {
  /*
   * RESET THE ZOOM BEFORE LAYING OUT. This line is the whole fix for a graph
   * that shrank a little more every time you opened another note.
   *
   * breadthfirst spreads its rows and columns to fill the viewport measured in
   * MODEL units, and that extent is `container_px / zoom` — so the lower the
   * current zoom, the larger the area it thinks it has, and the further apart
   * it puts everything. Then the fit that follows lowers the zoom to suit, and
   * the next note's layout starts from THAT zoom and spreads further again. It
   * compounds. Measured at 375x812, clicking between a 7-node note and a
   * 16-node note with the zoom left alone:
   *
   *   small   963x277    zoom 0.3295   0 nodes outside
   *   max    1947x576    zoom 0.1238   0
   *   small  3773x1958   zoom 0.0639   0
   *   max    6874x2880   zoom 0.05     2   <- pinned to minZoom, clipping
   *   small  9582x4859   zoom 0.05     2
   *
   * Four notes in and the graph is an unreadable speck against the floor. This
   * is NOT caused by the floor and lowering it would only have postponed it.
   * Pinning the zoom first makes the geometry a function of the graph alone:
   * the same note lays out identically no matter what was on screen before.
   * Confirmed stable from zoom 1 and zoom 2 (both 963x277), because the
   * container at or above 1:1 is already smaller than the graph's intrinsic
   * spacing, so `avoidOverlap` sets the floor instead of the viewport.
   *
   * It is also not `nodeDimensionsIncludeLabels`: measured with that option
   * off, the same 7 nodes went 893x263 -> 3496x1818 -> 9606x4870 across the
   * same zooms.
   */
  cy.zoom(1);
  const layout = cy.layout(getInitialLayout(cy.nodes().length));
  layout.one('layoutstop', () => cy.fit(undefined, FIT_PADDING));
  layout.run();
}

/**
 * Place newly added sub-nodes directly below their parent keyword node
 * without touching any existing node positions.
 */
function placeSubNodes(cy, parentId, newNodeIds) {
  const parent = cy.getElementById(parentId);
  if (!parent.length) return;
  const px     = parent.position('x');
  const py     = parent.position('y');
  const count  = newNodeIds.length;
  const SPREAD = 72;
  const DROP   = 95;
  const startX = px - ((count - 1) / 2) * SPREAD;
  newNodeIds.forEach((id, i) => {
    const node = cy.getElementById(id);
    if (!node.length) return;
    node.position({ x: startX + i * SPREAD, y: py + DROP });
    node.lock();  // freeze so future layout calls skip it
  });
}

// ─── component ────────────────────────────────────────────────────────────────

// Canvas height. 480px was hard-coded, which is 1.28 times the height of a
// landscape phone: the card alone overflowed the screen. clamp() scales it
// with the viewport and keeps it readable, and the 480px ceiling comes back
// only on a screen both wide and tall enough to hold it. Gating that ceiling
// on width alone is what the first attempt did, and a landscape phone passes
// a width-only test while being far too short, so the height condition is the
// half that matters.
const CANVAS_H_CLASS =
  'h-[clamp(260px,45vh,480px)] [@media(min-width:768px)_and_(min-height:700px)]:h-[480px]';

export default function NoteGraph({ noteId }) {
  const containerRef = useRef(null);
  const cyRef        = useRef(null);
  const expandedRef  = useRef(new Set());

  const [loading,     setLoading]     = useState(false);
  const [error,       setError]       = useState('');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [hasData,     setHasData]     = useState(false);
  const [tooltip,     setTooltip]     = useState(null);
  const [boxW,        setBoxW]        = useState(0);

  // Init Cytoscape once
  useEffect(() => {
    if (!containerRef.current) return;
    const cy = cytoscape({
      container: containerRef.current,
      style: CY_STYLE,
      elements: [],
      userZoomingEnabled: true,
      userPanningEnabled: true,
      /*
       * minZoom bounds cy.fit() as well as the user's pinch, so it is a
       * statement about the largest graph that must still fit. 0.2 was the
       * old floor and it was too high.
       *
       * RE-MEASURED from scratch, because the figures this comment used to
       * carry described the flat-row layout that `roots: ['#root']` produced
       * (see runInitialLayout). They are replaced, not adjusted. The fixture
       * is sized from the real caps: extractKeywords' topN defaults to 10,
       * extractSubKeywords' limit is 5 per keyword, keyword nodes are
       * 44 + round(score*24) px, tag nodes 28. Worst realistic graph = 10
       * keywords + 5 tags + 50 sub-keywords = 66 nodes, every one expanded.
       *
       *   viewport   canvas      zoom needed   at floor?
       *   375x812    341x365.4   0.1251        no
       *   768x812    432x480     0.1687        no
       *   767x812    733x365.4   0.3130        no
       *   1280x812   944x480     0.4142        no
       *
       * So the floor has to be below 0.1251 and 0.05 clears it with about
       * 2.4x of room. The old 0.2 would clamp BOTH 375 and 768 — and 768 is
       * the surprise, because the 280px sidebar returns there while the
       * viewport is still narrow, so a tablet hits it too.
       *
       * 375 is the most demanding canvas, not 768: 341x365.4 is smaller than
       * 432x480 in both axes. (768 is the narrowest <main>, which is a
       * different measurement and belongs to the shell.)
       */
      minZoom: 0.05,
      maxZoom: 4,
      wheelSensitivity: 0.25,
    });
    cyRef.current = cy;
    return () => { cy.destroy(); cyRef.current = null; };
  }, []);

  // Re-fit on container resize. Cytoscape already calls cy.resize() itself,
  // from its own ResizeObserver, MutationObserver and window.resize handlers,
  // so the canvas never needed a listener here; cy.fit() is the part it does
  // not do. Observing the container rather than the window also catches the
  // causes a window listener misses: a sidebar opening, the card's own
  // padding stepping at a breakpoint, vh re-resolving when mobile browser
  // chrome slides away. It also catches the one that matters most here: the
  // canvas is display:none until the data arrives, so the switch to block is
  // itself a resize, and the fit it triggers is the first one that runs with
  // elements in the graph. Without it the graph sat at zoom 1, pan 0,0, with
  // all 13 nodes of the test fixture outside the canvas.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer = null;
    const refit = () => {
      timer = null;
      const cy = cyRef.current;
      if (!cy || el.clientWidth === 0 || el.clientHeight === 0) return;
      cy.resize();
      cy.fit(undefined, FIT_PADDING);
    };
    const ro = new ResizeObserver(() => {
      setBoxW(el.clientWidth);
      if (timer) clearTimeout(timer);
      timer = setTimeout(refit, 150);
    });
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => { ro.disconnect(); if (timer) clearTimeout(timer); };
  }, []);

  // Load graph when noteId changes
  useEffect(() => {
    if (!noteId || !cyRef.current) return;
    let mounted = true;
    setLoading(true);
    setError('');
    setHasData(false);
    expandedRef.current = new Set();

    api.get(`/graph/note/${noteId}`)
      .then(({ data }) => {
        if (!mounted || !cyRef.current) return;
        const elements = data?.elements || [];
        const cy = cyRef.current;
        cy.elements().remove();
        if (elements.length > 0) {
          cy.add(elements);
          runInitialLayout(cy);
        }
        setHasData(elements.length > 0);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err?.response?.data?.message || 'Failed to load graph');
      })
      .finally(() => { if (mounted) setLoading(false); });

    return () => { mounted = false; };
  }, [noteId]);

  // Click to expand / collapse keyword node
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const onClick = async (evt) => {
      const node = evt.target;
      if (!node.isNode() || node.data('type') !== 'keyword') return;
      const kw = node.data('keyword');
      if (!kw) return;

      if (expandedRef.current.has(kw)) {
        // Collapse
        // Unlock remaining nodes before removing children
        cy.elements(`[parentKeyword = "${kw}"]`).unlock().remove();
        cy.edges().filter((e) => e.target().data('parentKeyword') === kw).unlock().remove();
        node.removeClass('expanded');
        expandedRef.current.delete(kw);
        // No layout re-run — existing positions are untouched
        return;
      }

      // Expand
      try {
        const { data } = await api.get(
          `/graph/note/${noteId}/expand/${encodeURIComponent(kw)}`
        );
        const newEls = data?.elements || [];
        if (!newEls.length) return;
        const existing = new Set(cy.elements().map((el) => el.id()));
        const toAdd = newEls.filter((el) => !existing.has(el.data.id));
        if (toAdd.length) {
          cy.add(toAdd);
          node.addClass('expanded');
          expandedRef.current.add(kw);
          // Place new sub-nodes below parent without disturbing existing layout
          const newNodeIds = toAdd
            .filter((el) => !el.data.id.startsWith('e_') && !el.data.source)
            .map((el) => el.data.id);
          placeSubNodes(cy, `kw_${kw}`, newNodeIds);
        }
      } catch (err) {
        console.error('Expand failed', err);
      }
    };

    cy.on('tap', 'node', onClick);
    return () => cy.removeListener('tap', 'node', onClick);
  }, [noteId]);

  // Hover tooltip
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const onOver = (evt) => {
      const node = evt.target;
      if (!node.isNode()) return;
      const rp = node.renderedPosition();
      setTooltip({
        label:    node.data('label'),
        type:     node.data('type'),
        score:    node.data('score'),
        expanded: expandedRef.current.has(node.data('keyword')),
        x: rp.x,
        y: rp.y,
      });
      if (node.data('type') === 'keyword') {
        containerRef.current.style.cursor = 'pointer';
      }
    };
    const onOut = () => {
      setTooltip(null);
      if (containerRef.current) containerRef.current.style.cursor = 'default';
    };

    cy.on('mouseover', 'node', onOver);
    cy.on('mouseout',  'node', onOut);
    return () => {
      cy.removeListener('mouseover', 'node', onOver);
      cy.removeListener('mouseout',  'node', onOut);
    };
  }, []);

  const handleReset = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements('[level = 2]').unlock().remove();
    cy.nodes('.keyword-node').unlock().removeClass('expanded');
    cy.nodes().unlock();
    expandedRef.current = new Set();
    runInitialLayout(cy);
  }, []);

  const handleCollapse = () => {
    setIsCollapsed((v) => {
      if (v) setTimeout(() => cyRef.current?.fit(undefined, FIT_PADDING), 60);
      return !v;
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <p className="text-sm font-semibold text-slate-700">Note Graph</p>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 transition-colors"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleCollapse}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 transition-colors"
          >
            {isCollapsed ? 'Expand' : 'Collapse'}
          </button>
        </div>
      </div>

      {/* States */}
      {loading && (
        <div className={`flex items-center justify-center gap-2 ${CANVAS_H_CLASS}`}>
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-500" />
          <span className="text-sm text-slate-400">Building graph…</span>
        </div>
      )}

      {!loading && error && (
        <div className="m-4 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-600">
          {error}
        </div>
      )}

      {!loading && !error && !hasData && (
        <div className={`flex items-center justify-center ${CANVAS_H_CLASS}`}>
          <p className="text-sm text-slate-400">Save the note first to generate the graph</p>
        </div>
      )}

      {!loading && hasData && isCollapsed && (
        <div
          className={`flex items-center justify-center rounded-b-xl border-t border-dashed border-slate-200 bg-slate-50 ${CANVAS_H_CLASS}`}
        >
          <div className="text-center">
            <p className="mb-2 text-sm text-slate-400">Graph hidden</p>
            <button
              type="button"
              onClick={() => setIsCollapsed(false)}
              className="rounded-md bg-slate-700 px-3 py-1.5 text-xs text-white hover:bg-slate-600 transition-colors"
            >
              Show graph
            </button>
          </div>
        </div>
      )}

      {/* Cytoscape canvas — always mounted, hidden via CSS when not needed */}
      <div className="relative">
        <div
          ref={containerRef}
          className={`w-full rounded-b-xl ${CANVAS_H_CLASS}`}
          style={{
            display: loading || isCollapsed || (!loading && !hasData) ? 'none' : 'block',
          }}
        />

        {/* Tooltip */}
        {tooltip && !isCollapsed && (
          <div
            className="pointer-events-none absolute z-10 max-w-[180px] rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs text-slate-700 shadow-md backdrop-blur-sm"
            // Clamped to the card, not the viewport: this tooltip is a child
            // of the canvas wrapper. 188 = max-w-[180px] plus the 8px margin.
            style={{ left: Math.max(4, Math.min(tooltip.x + 14, (boxW || 9999) - 188)), top: tooltip.y - 12 }}
          >
            <p className="truncate font-semibold text-slate-800">{tooltip.label}</p>
            <p className="mt-0.5 capitalize text-slate-500">{tooltip.type}</p>
            {tooltip.type === 'keyword' && (
              <>
                {tooltip.score !== undefined && (
                  <p className="text-slate-400">Importance: {Math.round(tooltip.score * 100)}%</p>
                )}
                <p className="mt-0.5 text-indigo-500">
                  {tooltip.expanded ? '▾ Click to collapse' : '▸ Click to expand'}
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {/* Legend */}
      {!isCollapsed && hasData && !loading && (
        <div className="flex flex-wrap items-center justify-center gap-4 border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">
          {[
            { color: '#6366f1', label: 'Note' },
            { color: '#10b981', label: 'Keyword (click to expand)' },
            { color: '#64748b', label: 'Sub-concept' },
            { color: '#f59e0b', label: 'Tag' },
          ].map(({ color, label }) => (
            <div key={label} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: color }} />
              <span>{label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}