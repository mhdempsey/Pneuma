'use client';

import { useState, useEffect, type FormEvent } from 'react';

interface Job {
  id: number | string;
  name: string;
  message: string | null;
  tier: string;
  status: string;
  attempts: number;
  created_at: string;
  printed_at: string | null;
  error: string | null;
  has_image: number;
}

export default function Archive() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const loadArchive = () => {
    setLoading(true);
    fetch('/api/archive')
      .then(res => {
        if (res.status === 401) {
          setNeedsAuth(true);
          setLoading(false);
          return null;
        }
        if (!res.ok) throw new Error('Failed to load');
        return res.json();
      })
      .then(data => {
        if (data) {
          setJobs(data.jobs);
          setNeedsAuth(false);
        }
      })
      .catch(() => setError('Could not load archive'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadArchive(); }, []);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');

    const res = await fetch('/api/archive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (res.ok) {
      setPassword('');
      loadArchive();
    } else {
      setAuthError('wrong password');
    }
  };

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr + 'Z');
    return d.toLocaleString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true,
    });
  };

  const statusColor = (status: string) => {
    switch (status) {
      case 'printed': return 'text-success';
      case 'pending': return 'text-primary';
      case 'printing': return 'text-primary/70';
      case 'failed': return 'text-error';
      default: return 'text-parchment-faint';
    }
  };

  return (
    <main className="relative min-h-screen px-4 py-20 overflow-hidden">
      {/* Background image */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-5 pointer-events-none"
        style={{ backgroundImage: 'url(/bg.png)' }}
      />

      <div className="relative z-10 max-w-[640px] mx-auto">
        {/* Header — asymmetric */}
        <div className="mb-12">
          <a href="/" className="font-serif italic text-[36px] font-normal tracking-[-0.02em] text-primary leading-none hover:text-primary/80 transition-colors">
            pneuma
          </a>
          <p className="text-parchment-faint text-[11px] uppercase tracking-[0.08em] font-label font-medium mt-2 ml-0.5">
            Archive
          </p>
        </div>

        {/* Login gate */}
        {needsAuth && (
          <div className="max-w-[360px]">
            <div className="bg-primary-container/30 backdrop-blur-[16px] px-10 py-10">
              <p className="text-parchment-dim text-[15px] font-serif italic mb-6">enter admin password</p>
              <form onSubmit={handleLogin} className="space-y-5">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setAuthError(''); }}
                  placeholder="password"
                  className="w-full bg-transparent border-b border-outline-variant focus:border-primary outline-none py-2.5 text-parchment placeholder:text-parchment-faint/40 text-[16px] font-serif"
                  autoFocus
                />
                {authError && <p className="text-error text-[12px] font-label">{authError}</p>}
                <button
                  type="submit"
                  className="w-full py-3 font-serif text-[16px] italic bg-gradient-to-b from-primary to-primary-container text-on-primary hover:from-primary/90 hover:to-primary-container/90 transition-all"
                >
                  enter
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Loading */}
        {loading && !needsAuth && (
          <p className="text-parchment-faint font-serif italic">loading...</p>
        )}

        {/* Error */}
        {error && (
          <p className="text-error font-label">{error}</p>
        )}

        {/* Empty state */}
        {!loading && !error && !needsAuth && jobs.length === 0 && (
          <p className="text-parchment-faint font-serif italic">no notes yet</p>
        )}

        {/* Archive list — no dividers, tonal separation */}
        {!needsAuth && (
          <div className="space-y-6">
            {jobs.map(job => (
              <div key={job.id} className="bg-surface-low/60 backdrop-blur-sm px-6 py-5 hover:bg-surface-container/60 transition-colors">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-serif font-medium text-parchment text-[16px]">{job.name}</span>
                  <span className={`text-[11px] font-label font-medium uppercase tracking-[0.05em] ${statusColor(job.status)}`}>
                    {job.status}
                  </span>
                </div>

                {job.message && (
                  <p className="text-parchment-dim text-[15px] mt-2 leading-relaxed whitespace-pre-wrap font-serif">{job.message}</p>
                )}

                <div className="flex items-center gap-3 mt-3 text-[11px] text-parchment-faint font-label">
                  <span>{formatDate(job.created_at)}</span>
                  {job.has_image === 1 && <span>+ photo</span>}
                  <span className="text-parchment-faint/40">{job.tier}</span>
                </div>

                {job.error && (
                  <p className="text-error text-[11px] mt-1.5 font-label">{job.error}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
