'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

export interface StaffTaskItem {
  id: string
  farm_id: string
  assigned_to: string
  title: string
  category: string
  due_date: string | null
  priority: 'low' | 'normal' | 'high'
  status: 'pending' | 'in_progress' | 'done' | 'cancelled'
  done_at: string | null
  done_note: string | null
}

interface StaffTasksClientProps {
  farmId: string
  userId: string
  isAdmin: boolean
  todayKarachi: string
  initialTasks: StaffTaskItem[]
}

function normalizeTask(row: any): StaffTaskItem {
  return {
    id: row.id,
    farm_id: row.farm_id,
    assigned_to: row.assigned_to,
    title: row.title,
    category: row.category || 'General',
    due_date: row.due_date || null,
    priority: row.priority === 'high' || row.priority === 'low' ? row.priority : 'normal',
    status: row.status === 'done' ? 'done' : row.status === 'cancelled' ? 'cancelled' : 'pending',
    done_at: row.done_at || row.completed_at || null,
    done_note: row.done_note || null,
  }
}

export default function StaffTasksClient({
  farmId,
  userId,
  isAdmin,
  todayKarachi,
  initialTasks,
}: StaffTasksClientProps) {
  const supabase = useMemo(() => createClient(), [])
  const [tasks, setTasks] = useState<StaffTaskItem[]>(initialTasks)
  const [notesByTaskId, setNotesByTaskId] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  useEffect(() => {
    const channel = supabase
      .channel(`staff-tasks-${farmId}-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'team_tasks',
          filter: `farm_id=eq.${farmId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id
            if (deletedId) {
              setTasks((prev) => prev.filter((t) => t.id !== deletedId))
            }
            return
          }

          const incoming = normalizeTask(payload.new)
          if (!isAdmin && incoming.assigned_to !== userId) {
            setTasks((prev) => prev.filter((t) => t.id !== incoming.id))
            return
          }

          if (incoming.status === 'cancelled') {
            setTasks((prev) => prev.filter((t) => t.id !== incoming.id))
            return
          }

          setTasks((prev) => {
            const exists = prev.some((t) => t.id === incoming.id)
            if (!exists) return [incoming, ...prev]
            return prev.map((t) => (t.id === incoming.id ? incoming : t))
          })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [supabase, farmId, userId, isAdmin])

  const sortUrgentFirst = (a: StaffTaskItem, b: StaffTaskItem) => {
    const aUrgent = a.priority === 'high' ? 0 : 1
    const bUrgent = b.priority === 'high' ? 0 : 1
    if (aUrgent !== bUrgent) return aUrgent - bUrgent
    return (a.due_date || '9999-99-99').localeCompare(b.due_date || '9999-99-99')
  }

  const activeTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled')
  const doneTasks = tasks.filter((t) => t.status === 'done')

  // Aaj ke Tasks: due_date is today OR late (due_date < todayKarachi) OR no due_date
  const todayTasks = activeTasks
    .filter((t) => !t.due_date || t.due_date <= todayKarachi)
    .sort(sortUrgentFirst)

  // Kal / Aane wale Tasks: due_date > todayKarachi
  const upcomingTasks = activeTasks
    .filter((t) => Boolean(t.due_date) && String(t.due_date) > todayKarachi)
    .sort(sortUrgentFirst)

  const toggleDone = async (task: StaffTaskItem) => {
    setBusyId(task.id)
    setFeedback(null)

    const nextDone = task.status !== 'done'
    const noteText = nextDone ? (notesByTaskId[task.id] || '').trim() || null : null
    const nowIso = nextDone ? new Date().toISOString() : null

    const { data, error } = await supabase
      .from('team_tasks')
      .update({
        status: nextDone ? 'done' : 'pending',
        done_at: nowIso,
        done_note: noteText,
      })
      .eq('id', task.id)
      .eq('farm_id', farmId)
      .select()
      .single()

    setBusyId(null)

    if (error) {
      setFeedback('Masla aaya: ' + error.message)
      return
    }

    if (data) {
      const updated = normalizeTask(data)
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
    }
    setFeedback(nextDone ? 'Kaam Done mark ho gaya.' : 'Kaam wapis Pending ho gaya.')
  }

  const renderActiveCard = (task: StaffTaskItem) => {
    const isUrgent = task.priority === 'high'
    const isLate = Boolean(task.due_date) && String(task.due_date) < todayKarachi
    const isBusy = busyId === task.id

    return (
      <div
        key={task.id}
        className={`rounded-2xl border-2 p-4 sm:p-5 bg-white shadow-sm space-y-3.5 ${
          isUrgent ? 'border-red-500' : isLate ? 'border-red-300' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {isUrgent && (
            <span className="px-3 py-1 rounded-full bg-red-600 text-white text-sm font-bold">
              🚨 URGENT
            </span>
          )}
          {isLate && (
            <span className="px-3 py-1 rounded-full bg-red-100 text-red-700 border border-red-300 text-sm font-bold">
              LATE ({task.due_date})
            </span>
          )}
          {!isLate && task.due_date && (
            <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-sm font-semibold">
              Due: {task.due_date}
            </span>
          )}
          <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 text-sm font-semibold">
            {task.category}
          </span>
          <span
            className={`px-3 py-1 rounded-full text-sm font-bold ${
              isLate
                ? 'bg-red-600 text-white'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {isLate ? 'Late / Pending' : 'Pending'}
          </span>
        </div>

        <h3 className="text-xl sm:text-2xl font-bold text-slate-900 leading-snug">
          {task.title}
        </h3>

        <div>
          <input
            type="text"
            value={notesByTaskId[task.id] || ''}
            onChange={(e) =>
              setNotesByTaskId((prev) => ({ ...prev, [task.id]: e.target.value }))
            }
            placeholder="Kya hua? (optional note)"
            className="w-full px-4 py-3 text-base bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
          />
        </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => toggleDone(task)}
          className="w-full py-4 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xl font-bold shadow-sm transition cursor-pointer"
        >
          {isBusy ? 'Save ho raha hai...' : '✅ Done Karo'}
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-7">
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-base font-semibold">
          {feedback}
        </div>
      )}

      {/* 1. AAJ KE TASKS */}
      <section className="space-y-3.5">
        <h2 className="text-2xl font-extrabold text-slate-900">
          Aaj ke Tasks ({todayTasks.length})
        </h2>
        {todayTasks.length === 0 ? (
          <div className="p-6 rounded-2xl bg-white border border-slate-200 text-lg text-slate-500 text-center">
            Aaj ka koi pending kaam baqi nahi hai.
          </div>
        ) : (
          <div className="space-y-4">{todayTasks.map(renderActiveCard)}</div>
        )}
      </section>

      {/* 2. KAL / AANE WALE TASKS */}
      <section className="space-y-3.5">
        <h2 className="text-2xl font-extrabold text-slate-900">
          Kal / Aane wale Tasks ({upcomingTasks.length})
        </h2>
        {upcomingTasks.length === 0 ? (
          <div className="p-5 rounded-2xl bg-white border border-slate-200 text-base text-slate-500 text-center">
            Aane wale dino ka koi task nahi hai.
          </div>
        ) : (
          <div className="space-y-4">{upcomingTasks.map(renderActiveCard)}</div>
        )}
      </section>

      {/* 3. HO GAYE TASKS (NEECAY GREY ME) */}
      <section className="space-y-3.5">
        <h2 className="text-2xl font-extrabold text-slate-600">
          Ho gaye Tasks ({doneTasks.length})
        </h2>
        {doneTasks.length === 0 ? (
          <div className="p-5 rounded-2xl bg-slate-100 border border-slate-200 text-base text-slate-500 text-center">
            Abhi koi task Done nahi hua.
          </div>
        ) : (
          <div className="space-y-3.5">
            {doneTasks.map((task) => {
              const isBusy = busyId === task.id
              return (
                <div
                  key={task.id}
                  className="rounded-2xl border border-slate-300 bg-slate-200/80 p-4 sm:p-5 space-y-3 text-slate-700"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-3 py-1 rounded-full bg-slate-300 text-slate-800 text-sm font-bold">
                      Done
                    </span>
                    <span className="px-3 py-1 rounded-full bg-white/70 text-slate-700 text-sm font-semibold">
                      {task.category}
                    </span>
                    {task.priority === 'high' && (
                      <span className="px-3 py-1 rounded-full bg-red-100 text-red-700 text-sm font-bold">
                        🚨 Urgent
                      </span>
                    )}
                  </div>

                  <h3 className="text-xl font-bold text-slate-800 line-through">
                    {task.title}
                  </h3>

                  {task.done_note && (
                    <p className="text-base text-slate-700 bg-white/70 px-3.5 py-2 rounded-xl">
                      Note: {task.done_note}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => toggleDone(task)}
                    className="w-full py-3.5 px-5 rounded-2xl bg-slate-700 hover:bg-slate-800 disabled:opacity-60 text-white text-lg font-bold transition cursor-pointer"
                  >
                    {isBusy ? 'Save ho raha hai...' : '↩ Wapis Pending Karo'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}