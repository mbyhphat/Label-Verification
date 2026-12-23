import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, Outlet, Route, Routes, useParams } from 'react-router-dom'
import { membershipOptions } from '@/features/projects/queries'
import { isAdmin, projectPath, selectProject, type Project } from '@/features/projects/access'
import { SignOut } from '@/features/auth/SignOut'
import { Brand, Empty, Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { WorkspaceLayout } from '@/components/layout/WorkspaceLayout'
import { Overview } from '@/features/datasets/Overview'
import { Datasets } from '@/features/datasets/Datasets'
import { Review } from '@/features/review/Review'
import { Calibration } from '@/features/calibration/Calibration'
import { Assignments } from '@/features/assignments/Assignments'
import { Activity } from '@/features/projects/Activity'
import { NewProject } from '@/features/projects/NewProject'
import { Settings } from '@/features/projects/Settings'
import { Statistics } from '@/features/statistics/Statistics'
import { UniqueValues } from '@/features/statistics/UniqueValues'
import { useProject } from '@/features/projects/useProject'

function AdminOnly() {
  const project = useProject()
  return isAdmin(project.role) ? <Outlet context={project} /> : <Navigate replace to={projectPath(project.id)} />
}

function ProjectRoute({ projects, email, userId, memoryKey }: { projects: Project[]; email: string; userId: string; memoryKey: string }) {
  const { projectId } = useParams()
  const project = selectProject(projects, projectId)
  useEffect(() => {
    if (project) localStorage.setItem(memoryKey, project.id)
  }, [project, memoryKey])
  if (!project) return <Navigate replace to="/" />
  return <WorkspaceLayout key={project.id} projects={projects} project={project} email={email} userId={userId} />
}

export default function Workspace({ userId, email }: { userId: string; email: string }) {
  const query = useQuery(membershipOptions(userId))
  const projects = query.data ?? []
  if (query.isPending) return <Loading title="Checking project access…" />
  if (!projects.length) {
    return (
      <main className="center-screen">
        <section className="max-w-lg space-y-6">
          <Brand />
          {query.isError ? <Failure error={query.error} retry={query.refetch} /> : (
            <Empty title="No active projects">
              Ask a project admin for a private invite link for {email}.
              <Button className="mt-5 block mx-auto" onClick={() => query.refetch()} disabled={query.isFetching}>
                Check access again
              </Button>
            </Empty>
          )}
          <SignOut />
        </section>
      </main>
    )
  }
  const memoryKey = 'workspace.project.' + userId
  const home = selectProject(projects, undefined, localStorage.getItem(memoryKey)) ?? projects[0]
  return (
    <Routes>
      <Route path="/projects/:projectId" element={<ProjectRoute projects={projects} email={email} userId={userId} memoryKey={memoryKey} />}>
        <Route index element={<Navigate replace to="overview" />} />
        <Route path="overview" element={<Overview />} />
        <Route path="datasets" element={<Datasets />} />
        <Route path="review" element={<Review userId={userId} />} />
        <Route path="assignments" element={<Assignments userId={userId} />} />
        <Route path="values" element={<UniqueValues userId={userId} />} />
        <Route path="calibration" element={<Calibration userId={userId} />} />
        <Route element={<AdminOnly />}>
          <Route path="imports" element={<Activity kind="imports" />} />
          <Route path="exports" element={<Activity kind="exports" />} />
          <Route path="statistics" element={<Statistics />} />
          <Route path="new" element={<NewProject userId={userId} />} />
          <Route path="settings" element={<Settings userId={userId} />} />
        </Route>
        <Route path="*" element={<Navigate replace to="../overview" />} />
      </Route>
      <Route path="*" element={<Navigate replace to={projectPath(home.id)} />} />
    </Routes>
  )
}
