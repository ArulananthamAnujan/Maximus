import { useState, useEffect } from 'react';
import {
  Search, Download, Trash2, UserCheck, UserX, Shield,
  GraduationCap, BookOpen, X, UserPlus,
} from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { adminNavItems } from './adminNav';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import Badge from '../../components/ui/Badge';
import AddPersonModal, { type AddPersonKind } from '../../components/admin/AddPersonModal';
import type { Profile } from '../../types';

const ROLE_COLORS: Record<string, 'error' | 'info' | 'success'> = {
  admin: 'error', teacher: 'info', student: 'success',
};
const ROLE_ICONS: Record<string, React.ElementType> = {
  admin: Shield, teacher: BookOpen, student: GraduationCap,
};

export default function AdminUsers() {
  const [users, setUsers]               = useState<Profile[]>([]);
  const [loading, setLoading]           = useState(true);
  const [search, setSearch]             = useState('');
  const [roleFilter, setRoleFilter]     = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null);
  const [editTarget, setEditTarget]     = useState<Profile | null>(null);
  const [editRole, setEditRole]         = useState('');
  const [editName, setEditName]         = useState('');
  const [adding, setAdding]             = useState<AddPersonKind | null>(null);
  const { toast } = useToast();

  const fetchUsers = async () => {
    let q = supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (roleFilter !== 'all') q = q.eq('role', roleFilter);
    if (statusFilter === 'active')   q = q.eq('is_active', true);
    if (statusFilter === 'inactive') q = q.eq('is_active', false);
    if (search) q = q.or(`full_name.ilike.%${search}%,email.ilike.%${search}%`);
    const { data } = await q;
    if (data) setUsers(data as Profile[]);
    setLoading(false);
  };

  useEffect(() => { fetchUsers(); }, [search, roleFilter, statusFilter]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-create-user`,
      { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` }, body: JSON.stringify({ user_id: deleteTarget.id }) }
    );
    const result = await res.json();
    if (!res.ok || result.error) { toast.error(result.error || 'Failed to delete user'); }
    else { toast.success('User deleted'); fetchUsers(); }
    setDeleteTarget(null);
  };

  const handleUpdateUser = async () => {
    if (!editTarget) return;
    const { error } = await supabase.from('profiles').update({ role: editRole, full_name: editName }).eq('id', editTarget.id);
    if (!error) { toast.success('User updated'); fetchUsers(); }
    else { toast.error('Failed to update user'); }
    setEditTarget(null);
  };

  const handleToggleActive = async (user: Profile) => {
    const { error } = await supabase.from('profiles').update({ is_active: !user.is_active }).eq('id', user.id);
    if (!error) { toast.success(`User ${user.is_active ? 'deactivated' : 'activated'}`); fetchUsers(); }
  };

  const exportCSV = () => {
    const header = 'Name,Email,Role,Status,Created At\n';
    const rows = users.map(u =>
      `"${u.full_name}","${u.email}","${u.role}","${u.is_active ? 'Active' : 'Inactive'}","${new Date(u.created_at).toLocaleDateString('en-AU')}"`
    ).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'maximus-users.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const totals = {
    admin: users.filter(u => u.role === 'admin').length,
    teacher: users.filter(u => u.role === 'teacher').length,
    student: users.filter(u => u.role === 'student').length,
  };

  return (
    <DashboardLayout navItems={adminNavItems} title="Users" subtitle="Manage all platform users">
      <div className="space-y-5">

        {/* Stats */}
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: 'Admins',   count: totals.admin,   icon: Shield,       color: 'text-red-600 bg-red-50 dark:bg-red-900/20' },
            { label: 'Teachers', count: totals.teacher, icon: BookOpen,     color: 'text-blue-600 bg-blue-50 dark:bg-blue-900/20' },
            { label: 'Students', count: totals.student, icon: GraduationCap, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20' },
          ].map(s => (
            <div key={s.label} className={`card p-4 flex items-center gap-3 ${s.color}`}>
              <s.icon className="w-5 h-5 shrink-0" />
              <div>
                <p className="text-2xl font-bold">{s.count}</p>
                <p className="text-xs font-medium opacity-75">{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Toolbar */}
        <div className="flex flex-col lg:flex-row gap-3 justify-between">
          <div className="flex gap-2 flex-1 max-w-2xl flex-wrap">
            <div className="relative flex-1 min-w-48">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input type="text" placeholder="Search by name or email..." value={search} onChange={e => setSearch(e.target.value)} className="input-field pl-9 py-2 text-sm" />
            </div>
            <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} className="input-field py-2 text-sm w-32">
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="co_admin">Co-Admin</option>
              <option value="teacher">Teacher</option>
              <option value="student">Student</option>
            </select>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="input-field py-2 text-sm w-32">
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="flex gap-2 shrink-0 flex-wrap">
            <button onClick={exportCSV} className="flex items-center gap-2 px-4 py-2 text-sm font-medium border border-gray-200 dark:border-navy-600 rounded-lg hover:bg-gray-50 dark:hover:bg-navy-700 transition-colors text-gray-700 dark:text-gray-300">
              <Download className="w-4 h-4" /> Export CSV
            </button>
            <button onClick={() => setAdding('student')} className="flex items-center gap-2 btn-primary text-sm py-2">
              <GraduationCap className="w-4 h-4" /> Add student
            </button>
            <button onClick={() => setAdding('teacher')} className="flex items-center gap-2 btn-primary text-sm py-2">
              <BookOpen className="w-4 h-4" /> Add teacher
            </button>
            <button onClick={() => setAdding('staff')} className="flex items-center gap-2 px-4 py-2 text-sm font-medium border border-gray-200 dark:border-navy-600 rounded-lg hover:bg-gray-50 dark:hover:bg-navy-700 transition-colors text-gray-700 dark:text-gray-300" title="Add a co-admin or admin">
              <UserPlus className="w-4 h-4" /> Add staff
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 dark:bg-navy-700/50 border-b border-gray-100 dark:border-navy-700">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">User</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider hidden md:table-cell">Role</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider hidden sm:table-cell">Status</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider hidden lg:table-cell">Joined</th>
                  <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-navy-700">
                {loading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i}>{[1,2,3,4,5].map(j => (
                      <td key={j} className="px-4 py-3"><div className="h-4 bg-gray-200 dark:bg-navy-700 rounded animate-pulse" /></td>
                    ))}</tr>
                  ))
                ) : users.length === 0 ? (
                  <tr><td colSpan={5} className="text-center py-12 text-gray-400 text-sm">No users found</td></tr>
                ) : users.map(user => {
                  const RoleIcon = ROLE_ICONS[user.role] || GraduationCap;
                  return (
                    <tr key={user.id} className="hover:bg-gray-50 dark:hover:bg-navy-700/30 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-sky-500 to-blue-700 flex items-center justify-center text-white text-sm font-bold shrink-0">
                            {(user.full_name?.[0] || user.email[0]).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-medium text-gray-900 dark:text-white text-sm">{user.full_name || '—'}</p>
                            <p className="text-xs text-gray-400">{user.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">
                        <div className="flex items-center gap-1.5">
                          <RoleIcon className="w-3.5 h-3.5 text-gray-400" />
                          <Badge variant={ROLE_COLORS[user.role] || 'default'}>{user.role}</Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden sm:table-cell">
                        <Badge variant={user.is_active ? 'success' : 'error'}>{user.is_active ? 'Active' : 'Inactive'}</Badge>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 hidden lg:table-cell">
                        {new Date(user.created_at).toLocaleDateString('en-AU')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => handleToggleActive(user)}
                            className={`p-1.5 rounded-lg transition-colors ${user.is_active ? 'text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20' : 'text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-900/20'}`}
                            title={user.is_active ? 'Deactivate' : 'Activate'}>
                            {user.is_active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                          </button>
                          <button onClick={() => { setEditTarget(user); setEditRole(user.role); setEditName(user.full_name || ''); }}
                            className="p-1.5 rounded-lg text-sky-500 hover:bg-sky-50 dark:hover:bg-sky-900/20 transition-colors" title="Edit User">
                            <BookOpen className="w-4 h-4" />
                          </button>
                          <button onClick={() => setDeleteTarget(user)}
                            className="p-1.5 rounded-lg text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors" title="Delete">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!loading && (
            <div className="px-4 py-3 border-t border-gray-100 dark:border-navy-700 text-xs text-gray-400">
              Showing {users.length} user{users.length !== 1 ? 's' : ''}
            </div>
          )}
        </div>
      </div>

      {/* ── Edit modal ─────────────────────────────────────────────────────── */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setEditTarget(null)} />
          <div className="relative bg-white dark:bg-navy-800 rounded-2xl shadow-2xl w-full max-w-md p-6 animate-slide-up">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-xl font-bold text-gray-900 dark:text-white">Edit User</h3>
              <button onClick={() => setEditTarget(null)} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-navy-700 transition-colors"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Full Name</label>
                <input type="text" value={editName} onChange={e => setEditName(e.target.value)} className="input-field" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Email</label>
                <input type="email" value={editTarget.email} disabled className="input-field opacity-50 cursor-not-allowed" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Role</label>
                <select value={editRole} onChange={e => setEditRole(e.target.value)} className="input-field">
                  <option value="student">Student</option>
                  <option value="teacher">Teacher</option>
                  <option value="co_admin">Co-Admin</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <div className="flex gap-3 justify-end mt-5">
              <button onClick={() => setEditTarget(null)} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-navy-600 rounded-xl hover:bg-gray-50 dark:hover:bg-navy-700 transition-colors">Cancel</button>
              <button onClick={handleUpdateUser} className="btn-primary text-sm py-2">Save Changes</button>
            </div>
          </div>
        </div>
      )}

      {adding && (
        <AddPersonModal kind={adding} isAdmin onClose={() => setAdding(null)} onCreated={fetchUsers} />
      )}

      <ConfirmDialog
        isOpen={!!deleteTarget}
        title="Delete User"
        message={`Are you sure you want to delete ${deleteTarget?.full_name || deleteTarget?.email}? This action cannot be undone.`}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        confirmText="Delete User"
      />
    </DashboardLayout>
  );
}
