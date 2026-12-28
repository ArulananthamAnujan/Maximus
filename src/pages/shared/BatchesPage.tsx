import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import type { NavItem } from '../../components/layout/DashboardLayout';
import CourseBatchesPanel from '../../components/batches/CourseBatchesPanel';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';

interface Props {
  navItems: NavItem[];
  /** Only the organisation's courses (for an organisation admin). */
  orgOnly?: boolean;
}

interface CourseOption { id: string; title: string; is_published: boolean | null }

/** Batches of a chosen course: for the platform admin, co-admins and organisation admins. */
export default function BatchesPage({ navItems, orgOnly }: Props) {
  const { orgMembership } = useAuth();
  const orgId = (orgMembership?.organization as { id?: string } | undefined)?.id ?? orgMembership?.org_id;
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<CourseOption[] | null>(null);
  const courseId = params.get('courseId') ?? '';

  useEffect(() => {
    if (orgOnly && !orgId) return;
    let query = supabase.from('courses').select('id, title, is_published').eq('is_archived', false).order('title');
    if (orgOnly) query = query.eq('org_id', orgId as string);
    query.then(({ data }) => {
      const list = (data ?? []) as CourseOption[];
      setCourses(list);
      if (!params.get('courseId') && list.length) setParams({ courseId: list[0].id }, { replace: true });
    });
  }, [orgOnly, orgId]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = courses?.find(c => c.id === courseId);

  return (
    <DashboardLayout navItems={navItems} title="Batches" subtitle="Run a course for several groups, each with its own start date and teachers">
      <div className="space-y-6">
        <div className="card p-4 flex items-center gap-3 flex-wrap">
          <label htmlFor="batch-course" className="text-sm font-medium text-slate-700 dark:text-slate-200">Course</label>
          <select
            id="batch-course"
            value={courseId}
            onChange={e => setParams({ courseId: e.target.value })}
            disabled={!courses?.length}
            className="input-field !w-auto min-w-[260px] max-w-full"
          >
            {!courses && <option>Loading…</option>}
            {courses?.length === 0 && <option value="">No courses yet</option>}
            {courses?.map(c => <option key={c.id} value={c.id}>{c.title}{c.is_published ? '' : ' (not published)'}</option>)}
          </select>
          {selected && !selected.is_published && (
            <span className="text-xs text-slate-500">You can set up batches before the course is published.</span>
          )}
        </div>
        {courseId ? (
          <CourseBatchesPanel key={courseId} courseId={courseId} />
        ) : courses?.length === 0 ? (
          <div className="card p-8 text-center text-sm text-slate-500">
            <Users className="w-8 h-8 text-slate-300 mx-auto mb-2" /> There are no courses to run in batches yet.
          </div>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
