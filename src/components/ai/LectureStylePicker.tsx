import { Mic, Video } from 'lucide-react';
import type { LectureStyle } from '../../lib/lectureApi';

interface Props {
  value: LectureStyle;
  onChange: (style: LectureStyle) => void;
}

/** Voice over the live board (ElevenLabs) or a presenter on screen (HeyGen). */
export default function LectureStylePicker({ value, onChange }: Props) {
  const option = (style: LectureStyle, title: string, detail: string, Icon: typeof Mic, tone: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === style}
      onClick={() => onChange(style)}
      className={`text-left rounded-xl border-2 px-3.5 py-3 transition-colors ${value === style ? `${tone} ring-2 ring-offset-0` : 'border-slate-200 hover:border-slate-300'}`}
    >
      <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><Icon className="w-4 h-4" /> {title}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </button>
  );
  return (
    <div>
      <p className="text-sm font-semibold text-slate-700 mb-2">How is the lecture presented?</p>
      <div role="radiogroup" aria-label="How the lecture is presented" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {option('voice', 'Voice + live board', 'An ElevenLabs voice reads the script while the board types the code and shows the key points. Ready in about a minute, and costs far less.', Mic, 'border-violet-500 bg-violet-50 ring-violet-200')}
        {option('presenter', 'Presenter video', 'A HeyGen presenter on screen with the board beside. Takes 10 to 30 minutes per part to make, charged by the minute.', Video, 'border-sky-500 bg-sky-50 ring-sky-200')}
      </div>
    </div>
  );
}
