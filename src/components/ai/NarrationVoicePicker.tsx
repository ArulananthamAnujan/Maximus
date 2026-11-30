import { useEffect, useRef, useState } from 'react';
import { Loader2, Play, Square, RefreshCw, Mic } from 'lucide-react';
import { callLectureApi } from '../../lib/lectureApi';
import type { NarrationVoice } from '../../lib/lectureApi';

interface Props {
  voiceId: string;
  onChange: (voiceId: string) => void;
}

const VOICE_KEY = 'maximus.narrationVoice';

/** The ElevenLabs voice that narrates a lecture over the live board, with a preview. */
export default function NarrationVoicePicker({ voiceId, onChange }: Props) {
  const [voices, setVoices] = useState<NarrationVoice[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialRef = useRef(voiceId);

  useEffect(() => {
    let active = true;
    setError('');
    callLectureApi<{ configured: boolean; voices: NarrationVoice[] }>('narration_voices')
      .then(r => {
        if (!active) return;
        setConfigured(r.configured !== false);
        const list = Array.isArray(r.voices) ? r.voices : [];
        setVoices(list);
        if (!initialRef.current && list.length) {
          let remembered = '';
          try { remembered = localStorage.getItem(VOICE_KEY) ?? ''; } catch { /* not available */ }
          onChangeRef.current(list.some(v => v.id === remembered) ? remembered : list[0].id);
        }
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not load the voices.'); });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => () => { audioRef.current?.pause(); }, []);

  const choose = (id: string) => {
    try { localStorage.setItem(VOICE_KEY, id); } catch { /* not available */ }
    onChange(id);
  };

  const preview = (v: NarrationVoice) => {
    audioRef.current?.pause();
    if (playing === v.id || !v.preview_url) { setPlaying(''); return; }
    const audio = new Audio(v.preview_url);
    audio.onended = () => setPlaying('');
    audioRef.current = audio;
    audio.play().then(() => setPlaying(v.id)).catch(() => setPlaying(''));
  };

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
        <span>{error}</span>
        <button onClick={() => setAttempt(n => n + 1)} className="flex items-center gap-1 text-xs font-semibold shrink-0 hover:underline"><RefreshCw className="w-3 h-3" /> Retry</button>
      </div>
    );
  }
  if (!configured) {
    return (
      <div role="status" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 space-y-1">
        <p className="font-semibold">Narrated lectures are not set up yet</p>
        <p className="text-xs">Add your ElevenLabs API key to Supabase as the secret <strong>ELEVENLABS_API_KEY</strong> (ElevenLabs: Developers, API keys), then open this window again.</p>
      </div>
    );
  }
  if (voices === null) {
    return <p className="text-sm text-slate-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading voices…</p>;
  }
  if (voices.length === 0) {
    return <p className="text-sm text-slate-500">Your ElevenLabs account has no voices yet. Add one in ElevenLabs (Voices), then open this window again.</p>;
  }

  return (
    <div>
      <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-1.5"><Mic className="w-4 h-4 text-violet-600" /> Voice</p>
      <div role="radiogroup" aria-label="Narration voice" className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
        {voices.map(v => {
          const selected = v.id === voiceId;
          const detail = [v.gender, v.accent, v.description].filter(Boolean).join(' · ');
          return (
            <div key={v.id} className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2 ${selected ? 'border-violet-500 bg-violet-50' : 'border-slate-200 hover:border-slate-300'}`}>
              <button type="button" role="radio" aria-checked={selected} onClick={() => choose(v.id)} className="flex-1 min-w-0 text-left">
                <p className="text-sm font-medium text-slate-800 truncate">{v.name}</p>
                {detail && <p className="text-[11px] text-slate-500 truncate capitalize">{detail}</p>}
              </button>
              {v.preview_url && (
                <button type="button" onClick={() => preview(v)} aria-label={`${playing === v.id ? 'Stop' : 'Listen to'} ${v.name}`}
                  className="shrink-0 w-8 h-8 rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-50">
                  {playing === v.id ? <Square className="w-3 h-3" /> : <Play className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
