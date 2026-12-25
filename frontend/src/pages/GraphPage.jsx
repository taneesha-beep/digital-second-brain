import React from 'react';
import { useNavigate } from 'react-router-dom';
import GlobalGraph from '../components/graph/GlobalGraph';

export default function GraphPage() {
  const navigate = useNavigate();

  return (
    // position:fixed + inset:0 makes this page truly full screen,
    // overriding any layout padding from parent routes
    <div style={{ position: 'fixed', inset: 0, zIndex: 40 }}>
      {/* The back button is handed to GlobalGraph rather than positioned here.
          Absolutely positioned at top-left it landed on top of the legend,
          which claimed the same corner — at every width, not just narrow ones.
          As a slot it becomes the first child of the graph's own top bar, so
          the layout, not a z-index, is what keeps the two apart. */}
      <GlobalGraph
        topLeft={
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-[13px] font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
          >
            ← Dashboard
          </button>
        }
      />
    </div>
  );
}
