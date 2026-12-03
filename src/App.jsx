import { useCallback, useEffect, useState } from 'react';
import './App.css';

const tg = window.Telegram?.WebApp;

// Получаем initData из Telegram WebApp или пустую строку (для dev-режима)
function getInitData() {
  return tg?.initData || '';
}

// Хелпер для API-запросов
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-InitData': getInitData(),
      ...options.headers,
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Ошибка ${res.status}`);
  }
  return res.json();
}

// Форматирование даты для отображения
function formatDeadline(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Проверка просрочки
function isOverdue(isoString, isCompleted) {
  if (!isoString || isCompleted) return false;
  return new Date(isoString).getTime() < Date.now();
}

// Парсинг даты+времени в ISO UTC для отправки на сервер
function toISO(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const local = new Date(`${dateStr}T${timeStr}`);
  return local.toISOString();
}

function App() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);

  // Поля формы
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const userName =
    tg?.initDataUnsafe?.user?.first_name ||
    tg?.initDataUnsafe?.user?.username ||
    'друг';

  // Инициализация Telegram WebApp
  useEffect(() => {
    if (tg) {
      tg.ready();
      tg.expand();
    }
  }, []);

  // Загрузка задач
  const loadTasks = useCallback(async () => {
    try {
      const data = await api('/api/tasks');
      setTasks(data);
      setError('');
    } catch (e) {
      setError(e.message || 'Не удалось загрузить задачи');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // loadTasks — асинхронная, все setState происходят после await,
    // поэтому каскадных рендеров здесь нет (правило не учитывает await).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTasks();
    // Периодическое обновление для актуализации статуса "просрочено"
    const interval = setInterval(loadTasks, 30000);
    return () => clearInterval(interval);
  }, [loadTasks]);

  // Создание задачи
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;

    setSubmitting(true);
    try {
      await api('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          deadline: toISO(date, time),
        }),
      });
      setTitle('');
      setDate('');
      setTime('');
      setShowForm(false);
      await loadTasks();
    } catch (e) {
      setError(e.message || 'Не удалось создать задачу');
    } finally {
      setSubmitting(false);
    }
  };

  // Переключение статуса выполнения
  const toggleTask = async (task) => {
    try {
      await api(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_completed: task.is_completed ? 0 : 1 }),
      });
      await loadTasks();
    } catch (e) {
      setError(e.message || 'Не удалось обновить задачу');
    }
  };

  // Удаление задачи
  const deleteTask = async (id) => {
    if (!window.confirm('Удалить задачу?')) return;
    try {
      await api(`/api/tasks/${id}`, { method: 'DELETE' });
      await loadTasks();
    } catch (e) {
      setError(e.message || 'Не удалось удалить задачу');
    }
  };

  return (
    <div className="app">
      <header className="header">
        <div>
          <p className="greeting">Привет, {userName} 👋</p>
          <h1 className="title">Список дел</h1>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowForm(true)}
          aria-label="Добавить задачу"
        >
          + Добавить
        </button>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button type="button" className="error-close" onClick={() => setError('')} aria-label="Закрыть">
            ×
          </button>
        </div>
      )}

      <main className="task-list" aria-live="polite">
        {loading ? (
          <p className="empty-state">Загрузка...</p>
        ) : tasks.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">📝</div>
            <p>Пока нет задач</p>
            <p className="empty-hint">Нажмите «+ Добавить», чтобы создать первую задачу</p>
          </div>
        ) : (
          tasks.map((task) => {
            const overdue = isOverdue(task.deadline, task.is_completed);
            return (
              <article
                key={task.id}
                className={`task-card ${task.is_completed ? 'completed' : ''} ${overdue ? 'overdue' : ''}`}
              >
                <label className="task-check">
                  <input
                    type="checkbox"
                    checked={!!task.is_completed}
                    onChange={() => toggleTask(task)}
                    aria-label={`Отметить задачу "${task.title}"`}
                  />
                  <span className="checkmark" aria-hidden="true"></span>
                </label>

                <div className="task-body">
                  <p className="task-title">{task.title}</p>
                  {task.deadline && (
                    <p className={`task-deadline ${overdue ? 'task-deadline-overdue' : ''}`}>
                      {overdue ? '⚠️ Просрочено · ' : '📅 '}
                      {formatDeadline(task.deadline)}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => deleteTask(task.id)}
                  aria-label={`Удалить задачу "${task.title}"`}
                  title="Удалить"
                >
                  🗑
                </button>
              </article>
            );
          })
        )}
      </main>

      {showForm && (
        <div className="modal-overlay" onClick={() => !submitting && setShowForm(false)} role="dialog" aria-modal="true" aria-label="Добавить задачу">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Новая задача</h2>
            <form onSubmit={handleSubmit}>
              <label className="field">
                <span className="field-label">Что нужно сделать? *</span>
                <input
                  type="text"
                  className="field-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Например: Позвонить врачу"
                  maxLength={200}
                  required
                  autoFocus
                />
              </label>

              <div className="field-row">
                <label className="field">
                  <span className="field-label">Дата</span>
                  <input
                    type="date"
                    className="field-input"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Время</span>
                  <input
                    type="time"
                    className="field-input"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                  />
                </label>
              </div>

              <p className="field-hint">🔔 Бот напомнит за 5 минут до указанного времени</p>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowForm(false)}
                  disabled={submitting}
                >
                  Отмена
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting || !title.trim()}>
                  {submitting ? 'Сохранение...' : 'Сохранить'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
