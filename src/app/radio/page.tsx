'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Radio, Play, Pause, SkipForward, SkipBack, Music, RefreshCw, Disc3, ChevronUp, ChevronDown, Trash2 } from 'lucide-react';

interface RadioTrack {
  id: string;
  logId?: string;
  mood?: string;
  title: string;
  requestedBy: string;
  isLive?: boolean;
}

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export default function CopperGiantRadioPage() {
  const [queue, setQueue] = useState<RadioTrack[]>([]);
  const [stations, setStations] = useState<RadioTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [apiReady, setApiReady] = useState(false);
  const [mode, setMode] = useState<'queue' | 'stations'>('queue');
  const [playerError, setPlayerError] = useState<string | null>(null);
  const playerRef = useRef<any>(null);
  const playlistRef = useRef<RadioTrack[]>([]);

  const activeList = mode === 'queue' && queue.length > 0 ? queue : stations;
  playlistRef.current = activeList;
  const currentTrack = activeList[currentIndex] || activeList[0] || null;

  const fetchRadioData = useCallback(async () => {
    try {
      const res = await fetch('/api/radio', { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok) {
        setQueue(data.queue || []);
        setStations(data.stations || []);
        if ((data.queue || []).length === 0) {
          setMode('stations');
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchRadioData();
    const timer = setInterval(fetchRadioData, 10000);
    return () => clearInterval(timer);
  }, [fetchRadioData]);

  useEffect(() => {
    if (window.YT && window.YT.Player) {
      setApiReady(true);
      return;
    }
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.body.appendChild(tag);
    window.onYouTubeIframeAPIReady = () => setApiReady(true);
  }, []);

  const handleNext = useCallback(() => {
    const list = playlistRef.current;
    if (list.length === 0) return;
    setCurrentIndex((prev) => (prev + 1) % list.length);
  }, []);

  const handlePrev = useCallback(() => {
    const list = playlistRef.current;
    if (list.length === 0) return;
    setCurrentIndex((prev) => (prev - 1 + list.length) % list.length);
  }, []);

  const handleRemoveTrack = async (logId?: string, idx?: number) => {
    if (!logId) return;
    const nextQueue = queue.filter((t) => t.logId !== logId);
    setQueue(nextQueue);
    if (typeof idx === 'number') {
      if (nextQueue.length === 0) {
        setMode('stations');
        setCurrentIndex(0);
      } else if (idx < currentIndex) {
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      } else if (idx === currentIndex && currentIndex >= nextQueue.length) {
        setCurrentIndex(0);
      }
    }
    await fetch('/api/radio', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ logId }),
    }).catch(() => {});
  };

  const handleMoveTrack = async (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= queue.length) return;
    const nextQueue = [...queue];
    const [moved] = nextQueue.splice(idx, 1);
    nextQueue.splice(targetIdx, 0, moved);
    setQueue(nextQueue);
    if (currentIndex === idx) setCurrentIndex(targetIdx);
    else if (currentIndex === targetIdx) setCurrentIndex(idx);

    const orderedLogIds = nextQueue.map((t) => t.logId).filter(Boolean);
    await fetch('/api/radio', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedLogIds }),
    }).catch(() => {});
  };

  useEffect(() => {
    if (!apiReady || !currentTrack) return;

    if (!playerRef.current) {
      playerRef.current = new window.YT.Player('cg-yt-player', {
        height: '100%',
        width: '100%',
        videoId: currentTrack.id,
        playerVars: {
          autoplay: 1,
          rel: 0,
          modestbranding: 1,
        },
        events: {
          onStateChange: (event: any) => {
            if (event.data === 1) {
              setIsPlaying(true);
              setPlayerError(null);
            }
            if (event.data === 2) setIsPlaying(false);
            if (event.data === 0) {
              handleNext();
            }
          },
          onError: (event: any) => {
            setIsPlaying(false);
            setPlayerError(`YouTube no permitió reproducir esta pista embebida (código ${event?.data ?? 'desconocido'}).`);
          },
        },
      });
    } else if (typeof playerRef.current.loadVideoById === 'function') {
      const loadedId = playerRef.current.getVideoData?.()?.video_id;
      if (loadedId !== currentTrack.id) {
        setPlayerError(null);
        playerRef.current.loadVideoById(currentTrack.id);
      }
    }
  }, [apiReady, currentTrack, handleNext]);

  const togglePlay = () => {
    if (!playerRef.current) return;
    if (isPlaying) {
      playerRef.current.pauseVideo?.();
    } else {
      playerRef.current.playVideo?.();
    }
  };

  return (
    <div className="min-h-screen bg-[#070708] text-white flex flex-col">
      {/* Header */}
      <header className="border-b border-white/10 bg-black/80 backdrop-blur px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#FF002C]/15 border border-[#FF002C]/40 flex items-center justify-center text-[#FF002C]">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-black tracking-tight flex items-center gap-2">
              COPPER GIANT <span className="text-[#FF002C]">RADIO</span>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-[#FF002C]/20 text-[#FF002C] border border-[#FF002C]/30">
                EN VIVO
              </span>
            </h1>
            <p className="text-xs text-zinc-400">
              Conectada a <span className="text-white font-semibold">#musica-y-vibe</span> · Reproducción continua sin cortes
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setMode('queue');
              setCurrentIndex(0);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-bold transition cursor-pointer ${
              mode === 'queue'
                ? 'bg-[#FF002C] text-white'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10 border border-white/10'
            }`}
          >
            Cola de Slack ({queue.length})
          </button>
          <button
            onClick={() => {
              setMode('stations');
              setCurrentIndex(0);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-bold transition cursor-pointer ${
              mode === 'stations'
                ? 'bg-[#FF002C] text-white'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10 border border-white/10'
            }`}
          >
            Emisoras 24/7 ({stations.length})
          </button>
          <button
            onClick={fetchRadioData}
            title="Actualizar cola"
            className="p-2 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Player Column */}
        <div className="lg:col-span-2 flex flex-col gap-4">
          <div className="aspect-video w-full rounded-xl overflow-hidden bg-black border border-white/10 shadow-2xl">
            <div id="cg-yt-player" className="w-full h-full" />
          </div>

          <div className="rounded-xl bg-[#111114] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Disc3 className={`w-8 h-8 text-[#FF002C] shrink-0 ${isPlaying ? 'animate-spin' : ''}`} />
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  {currentTrack?.title || 'Selecciona una pista o emisora'}
                </div>
                <div className="text-xs text-zinc-400">
                  Pedido por: <span className="text-zinc-200">{currentTrack?.requestedBy || 'Copper Giant Radio'}</span>
                </div>
                {playerError && (
                  <div className="text-[11px] text-amber-400 mt-1">{playerError}</div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handlePrev}
                className="p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                onClick={togglePlay}
                className="px-4 py-2.5 rounded-lg bg-[#FF002C] hover:brightness-110 text-white font-bold text-xs flex items-center gap-2 cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isPlaying ? 'Pausar' : 'Reproducir'}
              </button>
              <button
                onClick={handleNext}
                className="p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Queue / Stations Column */}
        <div className="rounded-xl bg-[#111114] border border-white/10 p-4 flex flex-col gap-3 max-h-[600px]">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-zinc-300">
              <Music className="w-4 h-4 text-[#FF002C]" />
              {mode === 'queue' ? 'Cola en vivo (#musica-y-vibe)' : 'Emisoras 24/7'}
            </div>
            <span className="text-[11px] font-mono text-zinc-500">{activeList.length} pistas</span>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
            {activeList.map((track, idx) => {
              const active = idx === currentIndex;
              return (
                <div
                  key={`${track.id}-${track.logId || idx}`}
                  onClick={() => setCurrentIndex(idx)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setCurrentIndex(idx);
                  }}
                  className={`w-full text-left p-3 rounded-lg border transition cursor-pointer ${
                    active
                      ? 'bg-[#FF002C]/15 border-[#FF002C]/50 text-white'
                      : 'bg-white/[0.02] border-white/5 text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-bold line-clamp-2 flex-1">{track.title}</div>
                    {mode === 'queue' && track.logId && (
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Subir en la cola"
                          disabled={idx === 0}
                          onClick={() => handleMoveTrack(idx, -1)}
                          className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30 text-zinc-300 cursor-pointer"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Bajar en la cola"
                          disabled={idx === activeList.length - 1}
                          onClick={() => handleMoveTrack(idx, 1)}
                          className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30 text-zinc-300 cursor-pointer"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Quitar de la cola"
                          onClick={() => handleRemoveTrack(track.logId, idx)}
                          className="p-1 rounded bg-white/5 hover:bg-[#FF002C]/30 text-zinc-300 hover:text-[#FF002C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1 flex items-center justify-between">
                    <span>{track.mood || track.requestedBy}</span>
                    {active && <span className="text-[#FF002C] font-mono text-[10px]">SONANDO</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
