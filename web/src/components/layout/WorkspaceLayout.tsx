import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, Outlet, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDownToLine, ArrowUpFromLine, ChartColumn, ChevronDown, ClipboardList, Database,
  LayoutDashboard, ListFilter, Menu, Plus, X, ScanText, Settings2, UsersRound,
} from 'lucide-react'
import { SignOut } from '@/features/auth/SignOut'
import { isAdmin, projectPath, type Project } from '@/features/projects/access'
import { memberNameOptions } from '@/features/projects/queries'
import { Button } from '@/components/ui/button'
import { Brand } from './Feedback'

const workspace = [
  { path: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { path: 'datasets', label: 'Datasets', Icon: Database },
  { path: 'review', label: 'Review', Icon: ScanText },
  { path: 'values', label: 'Unique values', Icon: ListFilter },
  { path: 'calibration', label: 'Calibration', Icon: UsersRound },
]
const admin = [
  { path: 'imports', label: 'Imports', Icon: ArrowDownToLine },
  { path: 'exports', label: 'Exports', Icon: ArrowUpFromLine },
  { path: 'statistics', label: 'Statistics', Icon: ChartColumn },
  { path: 'settings', label: 'Settings', Icon: Settings2 },
]

export function WorkspaceLayout({ project, projects, email, userId }: {
  project: Project; projects: Project[]; email: string; userId: string
}) {
  const { data: names = new Map<string, string>() } = useQuery(memberNameOptions(project.id))
  const identity = names.get(userId) ?? email
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [menuOpen, setMenuOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)

  const links = [...workspace]
  if (project.role !== 'viewer') links.push({
    path: 'assignments', label: isAdmin(project.role) ? 'Assignments' : 'My assignments', Icon: ClipboardList,
  })
  const groups = [{ name: 'Workspace', links }]
  if (isAdmin(project.role)) groups.push({ name: 'Admin', links: admin })

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <aside className="rail" onKeyDown={event => {
        if (menuOpen && event.key === 'Escape') {
          setMenuOpen(false)
          toggle.current?.focus()
        }
      }}>
        <div className="rail-heading">
          <Brand />
          <Button ref={toggle} className="min-[881px]:hidden hover:text-white aria-expanded:text-white" size="icon" variant="ghost"
            aria-expanded={menuOpen} aria-controls="navigation" aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X /> : <Menu />}
          </Button>
        </div>
        <div id="navigation" className="rail-body" data-open={menuOpen}>
          <div className="switcher">
            <div className="flex items-center justify-between">
              <span className="eyebrow">Project</span>
              {isAdmin(project.role) && <Link className="flex items-center gap-1 mb-2 text-primary text-sm hover:underline"
                onClick={() => setMenuOpen(false)} to={projectPath(project.id, 'new')}>
                <Plus size={16} /> New project
              </Link>}
            </div>
            <div className="relative">
              <select aria-label="Project" value={project.id}
                onChange={event => {
                  setMenuOpen(false)
                  navigate(projectPath(event.target.value))
                }}>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <ChevronDown size={16} />
            </div>
          </div>
          <nav aria-label="Project navigation">
            {groups.map(group => (
              <div className="nav-group" key={group.name}>
                {group.name === 'Admin' && <span className="eyebrow">Administration</span>}
                {group.links.map(({ path, label, Icon }) => (
                  <NavLink key={path} onClick={() => setMenuOpen(false)} to={{
                    pathname: projectPath(project.id, path),
                    search: params.has('dataset') ? '?dataset=' + encodeURIComponent(params.get('dataset')!) : '',
                  }}>
                    <Icon size={18} />{label}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="account">
            <div className="account-identity">
              <span className="avatar">{identity.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0">
                <div className="truncate text-sm" title={email}>{identity}</div>
                <p className="text-xs capitalize">{project.role}</p>
              </div>
            </div>
            <SignOut />
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        <main id="main" tabIndex={-1} className="content"><Outlet context={{ ...project, names }} /></main>
      </div>
    </div>
  )
}
