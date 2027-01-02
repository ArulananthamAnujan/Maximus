import { useState, useEffect, useMemo } from 'react';
import { courseOutline } from '../../lib/batches';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Star, BookOpen, CheckCircle2, ChevronDown, ChevronUp, ChevronRight,
  Play, FileText, Link as LinkIcon, ShoppingCart, Lock, Unlock,
  CreditCard, X, BarChart3, CalendarDays, Globe, Award, GraduationCap, Layers
} from 'lucide-react';
import PublicHeader from '../../components/layout/PublicHeader';
import PublicFooter from '../../components/layout/PublicFooter';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useHasCourseAccess } from '../../hooks/useAccess';
import { useEnrollInFreeCourse } from '../../hooks/useProgress';
import { toast as sonnerToast } from 'sonner';
import BdPayModal from '../../components/payments/BdPayModal';
import CurrencyToggle from '../../components/payments/CurrencyToggle';
import { courseTaka, useBdSettings, useDisplayCurrency } from '../../lib/displayCurrency';
import { formatTaka, methodInfo, myLatestManualPayment, type ManualPayment } from '../../lib/bdPayments';
import type { Course, Section } from '../../types';
import { parseCourseDescription, liftClosingLines, navLabel, type DescSection } from '../../lib/courseDescription';
import {
  DescSectionView, PaymentSectionView, SectionHeading, SectionShell,
} from '../../components/course/CourseAbout';

export default function CoursePreview() {
  const { id } = useParams<{ id: string }>();
  const [course, setCourse] = useState<Course | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [promoCode, setPromoCode] = useState('');
  const [discount, setDiscount] = useState(0);
  const [appliedPromo, setAppliedPromo] = useState('');
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const bdSettings = useBdSettings();
  const [myBd, setMyBd] = useState<ManualPayment | null>(null);
  const [showBd, setShowBd] = useState(false);
  const [currency] = useDisplayCurrency();
  const { user, profile } = useAuth();
  const navigate = useNavigate();

  const { hasAccess, reason, isLoading: accessLoading } = useHasCourseAccess(id);

  // The description, split into its own sections (Course Highlights, Learning Outcomes, …)
  const about = useMemo(() => {
    const parsed = parseCourseDescription(course?.description);
    const extra: DescSection[] = [];
    const learn = (course?.what_you_learn as string[] | undefined)?.filter(Boolean) ?? [];
    const reqs = (course?.requirements as string[] | undefined)?.filter(Boolean) ?? [];
    if (learn.length && !parsed.sections.some(x => x.kind === 'outcomes')) extra.push({ id: 'outcomes', kind: 'outcomes', title: "What You'll Learn", blocks: [{ kind: 'list', items: learn, ordered: true }] });
    if (reqs.length && !parsed.sections.some(x => x.kind === 'requirements')) extra.push({ id: 'requirements', kind: 'requirements', title: 'Entry Requirements', blocks: [{ kind: 'list', items: reqs, ordered: false }] });
    const { sections: body, closing } = liftClosingLines([...parsed.sections, ...extra]);
    const facts = parsed.sections.filter(x => x.kind === 'overview').flatMap(x => x.blocks.flatMap(b => (b.kind === 'facts' ? b.items : [])));
    return { intro: parsed.intro, sections: body, payment: parsed.payment, closing, facts };
  }, [course?.description, course?.what_you_learn, course?.requirements]);

  const [activeNav, setActiveNav] = useState('');
  useEffect(() => {
    if (loading) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>('main[data-course-about] > section[id]'));
    if (!els.length || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(entries => {
      const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActiveNav(visible[0].target.id);
    }, { rootMargin: '-160px 0px -60% 0px' });
    els.forEach(el => obs.observe(el));
    return () => obs.disconnect();
  }, [loading, about, sections.length]);
  const enrollMutation = useEnrollInFreeCourse();

  useEffect(() => {
    if (!id) return;
    const fetchData = async () => {
      const [courseRes, sectionsRes, outline] = await Promise.all([
        supabase.from('courses').select('*, teacher:profiles!teacher_id(full_name, avatar_url, bio)').eq('id', id).maybeSingle(),
        supabase.from('sections').select('*, lessons(id,title,type,duration_minutes,is_preview,order_index)').eq('course_id', id).order('order_index'),
        // Lesson titles for everyone, without opening the lessons themselves (published courses)
        courseOutline(id).catch(() => null),
      ]);
      if (courseRes.data) setCourse(courseRes.data as Course);
      if (sectionsRes.data) {
        const outlineLessons = new Map((outline ?? []).map(o => [o.id, o.lessons]));
        const sorted = sectionsRes.data.map(s => ({
          ...s,
          lessons: [...(outlineLessons.get(s.id) ?? s.lessons ?? [])].sort((a, b) => a.order_index - b.order_index),
        }));
        setSections(sorted as Section[]);
        if (sorted.length) setExpandedSections(new Set([sorted[0].id]));
      }
      setLoading(false);
    };
    fetchData();
  }, [id]);

  // Bangladesh payments: the school's bKash / Nagad / Rocket numbers, and this student's latest
  // Taka payment for the course (waiting to be checked, or not accepted)
  const refreshMyBd = () => {
    if (!user || !id) { setMyBd(null); return; }
    myLatestManualPayment(id, user.id).then(setMyBd).catch(() => setMyBd(null));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(refreshMyBd, [user?.id, id]);

  const openBdPay = () => {
    if (!user || !profile) { navigate('/login'); return; }
    setShowBd(true);
  };

  const applyPromo = async () => {
    if (!promoCode) return;
    if (!user) { sonnerToast.error('Please sign in to use a promo code'); return; }
    // Checked on the server (expiry, usage limit, course); checkout re-checks it and charges the reduced price.
    const { data: percent } = await supabase.rpc('validate_promo_code', { p_code: promoCode, p_course_id: id ?? null });
    if (percent) {
      setDiscount(percent);
      setAppliedPromo(promoCode.trim().toUpperCase());
      sonnerToast.success(`Promo applied! ${percent}% off`);
    } else {
      setDiscount(0);
      setAppliedPromo('');
      sonnerToast.error('Invalid or expired promo code');
    }
  };

  const handleEnrollFree = async () => {
    if (!user || !profile) { navigate('/login'); return; }
    if (!id) return;
    enrollMutation.mutate(id, {
      onSuccess: () => {
        sonnerToast.success('Enrolled successfully! Start learning now.');
        navigate(`/student/courses/${id}`);
      },
      onError: (err) => {
        sonnerToast.error(err instanceof Error ? err.message : 'Enrollment failed.');
      },
    });
  };

  const [checkoutLoading, setCheckoutLoading] = useState(false);

  const handleBuyNow = async () => {
    if (!user || !profile) { navigate('/login'); return; }
    if (!id || !course) return;
    setCheckoutLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { navigate('/login'); return; }
      const token = session.access_token;
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-create-checkout`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({ type: 'course', course_id: id, ...(appliedPromo ? { promo_code: appliedPromo } : {}) }),
        }
      );
      const data = await res.json();
      if (data.enrolled) {
        // A promo code covered the full price, so no payment step is needed.
        sonnerToast.success('Enrolled successfully! Start learning now.');
        navigate(`/student/courses/${id}`);
      } else if (data.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      } else if (data.error === 'Stripe not configured') {
        if (course.stripe_payment_link) {
          window.open(course.stripe_payment_link, '_blank', 'noopener,noreferrer');
        } else {
          setShowPaymentModal(true);
        }
      } else {
        sonnerToast.error(data.error || 'Failed to start checkout. Please try again.');
      }
    } catch {
      if (course.stripe_payment_link) {
        window.open(course.stripe_payment_link, '_blank', 'noopener,noreferrer');
      } else {
        sonnerToast.error('Failed to connect to payment service.');
      }
    } finally {
      setCheckoutLoading(false);
    }
  };

  const toggleSection = (sectionId: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const price = Number(course?.price_amount ?? course?.price ?? 0);
  const isFree = course?.is_free || price === 0;
  const finalPrice = price * (1 - discount / 100);
  // The course's own Taka price, or its AUD price at today's rate (nearest ৳10)
  const priceBdt = course ? (courseTaka(course, bdSettings) ?? 0) : 0;
  const bdOffered = priceBdt > 0;
  const bdLabels = (bdSettings?.accounts ?? []).map(a => methodInfo(a.method)?.label).filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' or $1');
  // Visitors in Bangladesh see the Taka price and pay with bKash / Nagad / Rocket first; others see AUD
  const showTaka = bdOffered && currency === 'BDT';
  const finalTaka = Math.round(priceBdt * (100 - discount) / 100);

  if (loading) {
    return (
      <div className="min-h-screen bg-white">
        <PublicHeader />
        <div className="pt-24 max-w-7xl mx-auto px-4 py-16">
          <div className="animate-pulse space-y-8">
            <div className="h-12 bg-slate-200 rounded w-3/4" />
            <div className="h-6 bg-slate-200 rounded w-full" />
            <div className="h-64 bg-slate-200 rounded" />
          </div>
        </div>
      </div>
    );
  }

  if (!course) return (
    <div className="min-h-screen bg-white">
      <PublicHeader />
      <div className="pt-24 text-center py-20">
        <h1 className="text-2xl font-bold text-slate-900">Course not found</h1>
        <Link to="/courses" className="mt-4 inline-block text-sky-600">Browse all courses</Link>
      </div>
      <PublicFooter />
    </div>
  );


  const renderEnrollmentCard = () => {
    if (accessLoading) {
      return <div className="h-12 bg-slate-100 rounded-xl animate-pulse" />;
    }

    if (hasAccess) {
      return (
        <div>
          <div className="flex items-center gap-2 text-emerald-600 text-sm font-semibold mb-3 bg-emerald-50 rounded-xl px-4 py-2.5">
            <Unlock className="w-4 h-4 shrink-0" />
            {reason === 'admin' ? 'Admin access' : reason === 'teacher' ? 'Instructor access' : 'You are enrolled'}
          </div>
          <button
            onClick={() => navigate(`/student/courses/${course.id}`)}
            className="w-full px-4 py-3 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl transition-colors text-center"
          >
            Continue Learning
          </button>
        </div>
      );
    }

    if (reason === 'payment_pending') {
      return (
        <div className="text-center py-3 px-4 bg-amber-50 border border-amber-200 rounded-xl">
          <p className="text-amber-700 font-semibold text-sm">Payment processing...</p>
          <p className="text-amber-600 text-xs mt-1">Your payment is being verified. Please check back shortly.</p>
        </div>
      );
    }

    if (!isFree && myBd?.status === 'pending') {
      return (
        <div className="py-3 px-4 bg-amber-50 border border-amber-200 rounded-xl">
          <p className="text-amber-800 font-semibold text-sm">We are checking your payment</p>
          <p className="text-amber-700 text-xs mt-1">
            {methodInfo(myBd.method)?.label} · {formatTaka(myBd.amount)} · TrxID <span className="font-mono">{myBd.transaction_id}</span>
            {' · '}sent {new Date(myBd.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
          </p>
          <p className="text-amber-700 text-xs mt-1">The course opens in My Courses as soon as it is confirmed.</p>
        </div>
      );
    }

    if (isFree) {
      return (
        <div>
          <div className="text-3xl font-bold text-slate-900 font-playfair mb-4">Free</div>
          <button
            onClick={handleEnrollFree}
            disabled={enrollMutation.isPending}
            className="w-full px-4 py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold rounded-xl transition-colors flex items-center justify-center gap-2 mb-3 shadow-lg shadow-emerald-600/20"
          >
            <Unlock className="w-4 h-4" />
            {enrollMutation.isPending ? 'Enrolling...' : 'Enrol for Free'}
          </button>
        </div>
      );
    }

    return (
      <div>
        {/* Price: Taka for visitors in Bangladesh (when the course has a Taka price), otherwise AUD */}
        <div className="mb-5">
          <div className="flex items-baseline gap-3">
            <span className="text-4xl font-bold text-slate-900 font-playfair tracking-tight">
              {showTaka ? formatTaka(finalTaka) : `A$${finalPrice.toFixed(2)}`}
            </span>
            {discount > 0 && (
              <span className="text-lg text-slate-400 line-through font-normal">{showTaka ? formatTaka(priceBdt) : `A$${price.toFixed(2)}`}</span>
            )}
          </div>
          {discount > 0 && (
            <span className="inline-block mt-1 text-xs font-bold text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              {discount}% off
            </span>
          )}
          {showTaka && (
            <p className="mt-1.5 text-sm text-slate-600">or <strong className="text-slate-900">A${finalPrice.toFixed(2)}</strong> by card</p>
          )}
          {bdOffered && <CurrencyToggle className="mt-3" />}
        </div>

        {myBd?.status === 'rejected' && (
          <div className="mb-4 py-2.5 px-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            <p className="font-semibold">Your {methodInfo(myBd.method)?.label} payment (TrxID <span className="font-mono">{myBd.transaction_id}</span>) was not accepted.</p>
            {myBd.review_note && <p className="mt-0.5">{myBd.review_note}</p>}
            <p className="mt-0.5">You can send it again below.</p>
          </div>
        )}

        {showTaka ? (
          <>
            <button
              onClick={openBdPay}
              className="w-full py-4 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold text-base rounded-xl transition-all duration-150 flex items-center justify-center gap-2.5 shadow-lg shadow-sky-600/30 hover:shadow-sky-600/40 mb-4"
            >
              <span aria-hidden="true" className="text-lg leading-none">৳</span><span>Enrol Now · pay with {bdLabels}</span>
            </button>
            <button
              onClick={handleBuyNow}
              disabled={checkoutLoading}
              className="w-full -mt-2 mb-4 py-3 border-2 border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-70"
            >
              {checkoutLoading
                ? <><span className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" /> Redirecting...</>
                : <><ShoppingCart className="w-4 h-4 shrink-0" /> Pay by card (A${finalPrice.toFixed(2)})</>}
            </button>
          </>
        ) : (
          <button
            onClick={handleBuyNow}
            disabled={checkoutLoading}
            className="w-full py-4 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold text-base rounded-xl transition-all duration-150 flex items-center justify-center gap-2.5 shadow-lg shadow-sky-600/30 hover:shadow-sky-600/40 mb-4 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {checkoutLoading ? (
              <><div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" /><span>Redirecting...</span></>
            ) : (
              <><ShoppingCart className="w-5 h-5 shrink-0" /><span>Enrol Now</span></>
            )}
          </button>
        )}

        {/* Promo code */}
        <div className="flex gap-2 mb-3">
          <input
            type="text"
            placeholder="Have a promo code?"
            value={promoCode}
            onChange={e => setPromoCode(e.target.value.toUpperCase())}
            className="input-field flex-1 text-sm py-2"
          />
          <button onClick={applyPromo} className="px-4 py-2 bg-slate-900 text-white text-sm rounded-lg hover:bg-slate-800 transition-colors font-semibold whitespace-nowrap">Apply</button>
        </div>

      </div>
    );
  };

  // Facts for the header: taken from the description's "Course Overview" where given
  const fact = (re: RegExp) => about.facts.find(f => re.test(f.label))?.value;
  const titleDuration = (() => {
    const m = course.title.match(/(\d+)\s*-?\s*(month|week)s?\b/i);
    return m ? `${m[1]} ${m[2].toLowerCase()}${Number(m[1]) > 1 ? 's' : ''}` : '';
  })();
  const duration = fact(/duration|length/i) || (course.duration_hours > 0 ? `${course.duration_hours} hours` : titleDuration);
  const levelText = fact(/^(course )?level$/i) || (course.level ? course.level[0].toUpperCase() + course.level.slice(1) : '');
  const teacher = course.teacher as { full_name?: string; avatar_url?: string | null; bio?: string | null } | undefined;
  const showRating = course.total_students > 0 && Number(course.rating) > 0;
  const heroFacts = [
    levelText && { icon: BarChart3, label: 'Level', value: levelText },
    duration && { icon: CalendarDays, label: 'Duration', value: duration },
    course.language && { icon: Globe, label: 'Language', value: course.language },
    course.total_lessons > 0 && { icon: BookOpen, label: 'Lessons', value: `${course.total_lessons} lessons` },
    { icon: Award, label: 'Certificate', value: 'On completion' },
  ].filter(Boolean).slice(0, 4) as { icon: typeof BookOpen; label: string; value: string }[];
  const includes = [
    duration && `Duration: ${duration}`,
    course.total_lessons > 0 && `${course.total_lessons} lessons`,
    'Certificate of completion',
    course.language && `Taught in ${course.language}`,
    'Access on mobile and desktop',
  ].filter(Boolean) as string[];
  const nav = [
    about.intro.length > 0 && { id: 'course-overview', label: 'Overview' },
    ...about.sections.map(x => ({ id: x.id, label: navLabel(x) })),
    sections.length > 0 && { id: 'lessons', label: 'Lessons' },
    about.payment && { id: 'payment', label: 'Payment' },
    teacher?.bio && { id: 'instructor', label: 'Instructor' },
  ].filter(Boolean) as { id: string; label: string }[];
  const scrollToEnrol = () => document.getElementById('enrol')?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <div className="bg-white min-h-screen">
      <PublicHeader />
      <div className="pt-20 lg:pt-24">
        {/* Header */}
        <header className="relative overflow-hidden bg-navy-950 text-white">
          <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(212,175,55,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(3,105,161,0.28),transparent_60%)]" />
          <div aria-hidden="true" className="absolute inset-0 opacity-[0.07] bg-[linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] bg-[size:48px_48px]" />
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 pb-12 lg:pb-16 lg:min-h-[24rem]">
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-slate-400 mb-7">
              <Link to="/courses" className="hover:text-white transition-colors">Courses</Link>
              {course.category && <><ChevronRight className="w-3.5 h-3.5" /><span className="text-slate-300">{course.category}</span></>}
            </nav>
            <div className="lg:w-2/3 lg:pr-12">
              <div className="flex flex-wrap items-center gap-2 mb-5">
                {course.category && <span className="rounded-full border border-gold-500/50 bg-gold-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-gold-300">{course.category}</span>}
                {isFree && <span className="rounded-full bg-emerald-500/15 border border-emerald-400/40 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">Free</span>}
              </div>
              <h1 className="font-playfair text-[2rem] sm:text-4xl lg:text-[2.75rem] font-bold leading-[1.15] tracking-tight">{course.title}</h1>
              {course.short_description && <p className="mt-4 text-lg text-slate-300 leading-8 max-w-2xl">{course.short_description}</p>}
              {showRating && (
                <div className="mt-5 flex items-center gap-2 text-sm">
                  <span className="flex">{[1, 2, 3, 4, 5].map(i => <Star key={i} className={`w-4 h-4 ${i <= Math.round(course.rating) ? 'fill-gold-400 text-gold-400' : 'text-slate-600'}`} />)}</span>
                  <span className="font-semibold text-gold-300">{Number(course.rating).toFixed(1)}</span>
                  <span className="text-slate-400">· {course.total_students} students</span>
                </div>
              )}
              <dl className="mt-8 grid grid-cols-2 sm:flex sm:flex-wrap gap-x-8 gap-y-4">
                {heroFacts.map(f => (
                  <div key={f.label} className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-lg bg-white/[0.07] ring-1 ring-white/10 flex items-center justify-center shrink-0"><f.icon className="w-4 h-4 text-gold-400" /></span>
                    <div>
                      <dt className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{f.label}</dt>
                      <dd className="text-sm font-medium text-white">{f.value}</dd>
                    </div>
                  </div>
                ))}
              </dl>
              {teacher?.full_name && (
                <div className="mt-8 flex items-center gap-3 border-t border-white/10 pt-6">
                  {teacher.avatar_url
                    ? <img src={teacher.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover ring-2 ring-gold-500/40" />
                    : <span className="w-10 h-10 rounded-full bg-gold-500/15 ring-2 ring-gold-500/40 flex items-center justify-center text-gold-300 font-semibold">{teacher.full_name[0]}</span>}
                  <div className="text-sm">
                    <p className="text-slate-400">Course instructor</p>
                    <p className="font-semibold text-white">{teacher.full_name}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Body */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
          <div className="grid lg:grid-cols-3 gap-x-12">
            {/* Enrolment card */}
            <aside className="lg:col-start-3 lg:row-start-1 relative z-10 -mt-6 lg:-mt-[19rem] mb-8 lg:mb-0">
              <div id="enrol" className="lg:sticky lg:top-28 rounded-2xl bg-white shadow-[0_24px_60px_-20px_rgba(7,13,26,0.35)] ring-1 ring-slate-200 overflow-hidden">
                <div className="relative aspect-[16/9] bg-slate-100">
                  <img
                    src={course.thumbnail_url || 'https://images.pexels.com/photos/3184291/pexels-photo-3184291.jpeg'}
                    alt=""
                    width={400}
                    height={225}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-navy-950/40 to-transparent" />
                </div>
                <div className="p-6">
                  {renderEnrollmentCard()}
                  <div className="mt-2 border-t border-slate-100 pt-5">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500 mb-3">This course includes</p>
                    <ul className="space-y-2.5 text-sm">
                      {includes.map(item => (
                        <li key={item} className="flex items-start gap-2.5 text-slate-700">
                          <CheckCircle2 className="w-4 h-4 text-gold-600 shrink-0 mt-0.5" />{item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </aside>

            <div className="lg:col-span-2 lg:col-start-1 lg:row-start-1 min-w-0">
              {/* Section links */}
              {nav.length > 2 && (
                <nav aria-label="On this page" className="sticky top-20 lg:top-24 z-20 -mx-4 sm:mx-0 mb-4 bg-white border-b border-slate-200 shadow-[0_-16px_0_#fff]">
                  <ul className="flex gap-1 overflow-x-auto px-4 sm:px-0 [scrollbar-width:none]">
                    {nav.map(n => (
                      <li key={n.id}>
                        <a
                          href={`#${n.id}`}
                          onClick={e => { e.preventDefault(); document.getElementById(n.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                          className={`block whitespace-nowrap px-3 py-3.5 text-sm font-medium border-b-2 transition-colors ${activeNav === n.id ? 'border-gold-500 text-navy-900' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
                        >
                          {n.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}

              <main data-course-about className="lg:pt-6">
                {about.intro.length > 0 && (
                  <SectionShell id="course-overview">
                    <SectionHeading icon={BookOpen} title="About This Course" />
                    <div className="space-y-5 border-l-2 border-gold-500/70 pl-5 sm:pl-6">
                      {about.intro.map((b, i) => b.kind === 'para'
                        ? <p key={i} className={i === 0 ? 'text-lg leading-8 text-slate-800' : 'leading-7 text-slate-600'}>{b.text}</p>
                        : b.kind === 'list'
                          ? <ul key={i} className="space-y-2">{b.items.map((t, j) => <li key={j} className="flex gap-3 text-slate-700 leading-7"><span aria-hidden="true" className="mt-[0.6rem] w-1.5 h-1.5 rounded-full bg-navy-700 shrink-0" />{t}</li>)}</ul>
                          : null)}
                    </div>
                  </SectionShell>
                )}

                {about.sections.map(x => <DescSectionView key={x.id} section={x} />)}

                {sections.length > 0 && (
                  <SectionShell id="lessons">
                    <SectionHeading icon={Layers} title="Course Lessons" />
                    <p className="text-slate-500 text-sm mb-4">
                      {sections.length} {sections.length === 1 ? 'section' : 'sections'}
                      {course.total_lessons > 0 && ` · ${course.total_lessons} lessons`}
                      {course.duration_hours > 0 && ` · ${course.duration_hours} hours in total`}
                    </p>
                    {!hasAccess && (
                      <div className="flex items-center gap-2 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 mb-4">
                        <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                        Lessons open once you enrol. Lessons marked "Preview" can be viewed now.
                      </div>
                    )}
                    <div className="border border-slate-200 rounded-2xl overflow-hidden">
                      {sections.map((section, idx) => (
                        <div key={section.id} className={idx > 0 ? 'border-t border-slate-200' : ''}>
                          <button
                            onClick={() => toggleSection(section.id)}
                            aria-expanded={expandedSections.has(section.id)}
                            className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50 transition-colors"
                          >
                            <span className="font-semibold text-slate-900 text-sm">{section.title}</span>
                            <span className="flex items-center gap-3 shrink-0">
                              <span className="text-xs text-slate-400">{section.lessons?.length || 0} lessons</span>
                              {expandedSections.has(section.id) ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                            </span>
                          </button>
                          {expandedSections.has(section.id) && section.lessons && (
                            <div className="bg-slate-50 divide-y divide-slate-100">
                              {section.lessons.map(lesson => (
                                <div key={lesson.id} className="flex items-center gap-3 px-5 py-3">
                                  {hasAccess || lesson.is_preview ? (
                                    lesson.type === 'video'
                                      ? <Play className="w-4 h-4 text-sky-500 shrink-0" />
                                      : lesson.type === 'pdf'
                                        ? <FileText className="w-4 h-4 text-red-400 shrink-0" />
                                        : <LinkIcon className="w-4 h-4 text-slate-400 shrink-0" />
                                  ) : (
                                    <Lock className="w-4 h-4 text-slate-300 shrink-0" />
                                  )}
                                  <span className={`text-sm flex-1 ${(!hasAccess && !lesson.is_preview) ? 'text-slate-500' : 'text-slate-700'}`}>{lesson.title}</span>
                                  {lesson.is_preview && (
                                    <span className="text-xs text-sky-600 font-semibold bg-sky-50 border border-sky-100 px-2 py-0.5 rounded-md">Preview</span>
                                  )}
                                  {lesson.duration_minutes > 0 && (
                                    <span className="text-xs text-slate-400">{lesson.duration_minutes}m</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </SectionShell>
                )}

                {about.payment && (
                  <PaymentSectionView
                    payment={about.payment}
                    inAppNote={bdOffered ? `Paying by ${bdLabels}? You can also use the Enrol button on this page: it asks for your transaction ID, so we can confirm your payment and open the course for you.` : undefined}
                  />
                )}

                {teacher?.bio && (
                  <SectionShell id="instructor">
                    <SectionHeading icon={GraduationCap} title="Your Instructor" />
                    <div className="flex flex-col sm:flex-row gap-5 rounded-2xl border border-slate-200 p-6">
                      {teacher.avatar_url
                        ? <img src={teacher.avatar_url} alt="" className="w-20 h-20 rounded-2xl object-cover shrink-0" />
                        : <span className="w-20 h-20 rounded-2xl bg-navy-900 text-gold-400 flex items-center justify-center text-2xl font-playfair font-bold shrink-0">{teacher.full_name?.[0]}</span>}
                      <div>
                        <p className="font-playfair text-xl font-bold text-slate-900">{teacher.full_name}</p>
                        <p className="mt-2 leading-7 text-slate-600 whitespace-pre-line">{teacher.bio}</p>
                      </div>
                    </div>
                  </SectionShell>
                )}
              </main>
            </div>
          </div>
        </div>

        {/* Closing call to action */}
        <section className="relative overflow-hidden bg-navy-950 text-white">
          <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.14),transparent_60%)]" />
          <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-gold-400 mb-4">Maximus Academy</p>
            {about.closing.length > 0 ? (
              <div className="space-y-3">
                {about.closing.map((t, i) => t.length <= 90
                  ? <p key={i} className="font-playfair text-2xl sm:text-3xl font-bold leading-snug">{t}</p>
                  : <p key={i} className="text-slate-300 leading-7 max-w-2xl mx-auto">{t}</p>)}
              </div>
            ) : (
              <p className="font-playfair text-2xl sm:text-3xl font-bold leading-snug">{course.title}</p>
            )}
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              {hasAccess ? (
                <button onClick={() => navigate(`/student/courses/${course.id}`)} className="px-7 py-3.5 rounded-xl bg-gold-500 hover:bg-gold-400 text-navy-950 font-bold transition-colors">Continue learning</button>
              ) : (
                <button onClick={scrollToEnrol} className="px-7 py-3.5 rounded-xl bg-gold-500 hover:bg-gold-400 text-navy-950 font-bold transition-colors">
                  {isFree ? 'Enrol for free' : 'Enrol in this course'}
                </button>
              )}
              <Link to="/contact" className="px-7 py-3.5 rounded-xl border border-white/25 hover:bg-white/10 font-semibold transition-colors">Ask a question</Link>
            </div>
          </div>
        </section>
      </div>
      <PublicFooter />

      {showBd && course && user && bdSettings && priceBdt > 0 && (
        <BdPayModal
          course={{ id: course.id, title: course.title, price_bdt: priceBdt }}
          userId={user.id}
          settings={bdSettings}
          promo={appliedPromo && discount > 0 ? { code: appliedPromo, percent: discount } : null}
          onClose={() => setShowBd(false)}
          onSubmitted={refreshMyBd}
        />
      )}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 relative">
            <button
              onClick={() => setShowPaymentModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-12 h-12 bg-sky-100 rounded-2xl flex items-center justify-center mb-4">
              <CreditCard className="w-6 h-6 text-sky-600" />
            </div>
            <h3 className="font-playfair text-xl font-bold text-slate-900 mb-2">Payment Coming Soon</h3>
            <p className="text-slate-500 text-sm mb-4 leading-relaxed">
              Secure online payment for <strong>{course.title}</strong> is being set up. Please contact us to complete your enrolment.
            </p>
            <div className="bg-slate-50 rounded-xl p-4 mb-4 text-sm text-slate-600">
              <p className="font-semibold mb-1">Course Price</p>
              <p className="text-2xl font-bold text-slate-900 font-playfair">A${finalPrice.toFixed(2)}</p>
            </div>
            <Link
              to="/contact"
              onClick={() => setShowPaymentModal(false)}
              className="w-full block text-center btn-primary"
            >
              Contact Us to Enrol
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
