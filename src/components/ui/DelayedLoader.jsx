import React, { useState, useEffect } from 'react';

// Mientras baja una sección se dibuja su silueta, no una rueda (22-12-2026): la
// página no salta y se siente más corta la espera. Si carga antes de 180 ms no
// alcanza a verse nada, que es lo mejor.
const DelayedLoader = () => {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 180);
    return () => clearTimeout(timer);
  }, []);

  if (!show) return null;

  return (
    <div role="status" aria-label="Cargando la sección" className="animate-pulse space-y-4">
      <div className="h-7 w-48 rounded-lg bg-[#ebe6dc]" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-xl border border-[#efe8dd] bg-white" />)}
      </div>
      <div className="h-[46dvh] rounded-xl border border-[#efe8dd] bg-white" />
    </div>
  );
};

export default DelayedLoader;
