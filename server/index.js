import express from 'express';
import dotenv from 'dotenv';
import cron from 'node-cron';
import db from './db.js';
import { verifyInitData } from './initCheck.js';
import { sendMessage } from './telegram.js';

dotenv.config();

const app = express();
app.use(express.json());

// ============================================================
// Планировщик напоминаний (in-memory + cron-свип)
// ============================================================

/** Таймеры по taskId — для отправки без задержек */
const timers = new Map();

/** Форматирование ISO-даты в локальный вид */
function formatLocal(isoString) {
  return new Date(isoString).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Атомарно помечает напоминание как отправленное.
 * Возвращает true, если захват удался (задача ещё не была отправлена).
 */
function claimReminder(taskId) {
  const res = db.prepare(
    'UPDATE tasks SET reminder_sent = 1 WHERE id = ? AND reminder_sent = 0 AND is_completed = 0'
  ).run(taskId);
  return res.changes === 1;
}

/** Собирает текст напоминания */
function reminderText(task) {
  return `⏰ <b>Напоминание</b>\n\nЗадача «${task.title}» начнётся через 5 минут!\n📅 Дедлайн: ${formatLocal(task.deadline)}`;
}

/** Планирует отправку напоминания для одной задачи */
function scheduleReminder(task) {
  // Сброс старого таймера
  const old = timers.get(task.id);
  if (old) {
    clearTimeout(old);
    timers.delete(task.id);
  }

  if (!task.deadline || task.reminder_sent || task.is_completed) return;

  const now = Date.now();
  const deadline = new Date(task.deadline).getTime();
  const reminderTime = deadline - 5 * 60 * 1000; // за 5 минут

  if (reminderTime <= now) {
    // Время напоминания уже прошло — не отправляем задним числом
    claimReminder(task.id);
    return;
  }

  const delay = reminderTime - now;

  timers.set(
    task.id,
    setTimeout(async () => {
      timers.delete(task.id);
      // Захват до отправки — защита от двойной отправки с cron-свипом
      if (!claimReminder(task.id)) return;

      try {
        await sendMessage(task.chat_id, reminderText(task));
        console.log(`✅ Reminder sent for task ${task.id}`);
      } catch (err) {
        console.error(`❌ Reminder failed for task ${task.id}:`, err.message);
      }
    }, delay)
  );

  console.log(`⏱ Scheduled reminder for task ${task.id} in ${(delay / 60000).toFixed(1)} min`);
}

/** Cron-свип каждые 30 секунд — страховка для задач после перезапуска сервера */
cron.schedule('*/30 * * * * *', async () => {
  const rows = db.prepare(
    `SELECT * FROM tasks
     WHERE reminder_sent = 0
       AND is_completed = 0
       AND deadline IS NOT NULL
       AND datetime(deadline) > datetime('now')
       AND datetime(deadline) <= datetime('now', '+5 minutes')`
  ).all();

  for (const task of rows) {
    if (timers.has(task.id)) continue;

    // Захват до отправки — защита от двойной отправки
    if (!claimReminder(task.id)) continue;

    try {
      await sendMessage(task.chat_id, reminderText(task));
      console.log(`✅ Cron reminder sent for task ${task.id}`);
    } catch (err) {
      console.error(`❌ Cron reminder failed for task ${task.id}:`, err.message);
    }
  }

  // Помечаем сильно просроченные ненапомненные задачи, чтобы не спамить после простоя
  const missed = db.prepare(
    `UPDATE tasks SET reminder_sent = 1
     WHERE reminder_sent = 0
       AND is_completed = 0
       AND deadline IS NOT NULL
       AND datetime(deadline) <= datetime('now')`
  ).run();

  if (missed.changes > 0) {
    console.log(`⏭ Marked ${missed.changes} missed reminders as sent`);
  }
});

// ============================================================
// Middleware авторизации по initData
// ============================================================
function authMiddleware(req, res, next) {
  const initData =
    req.headers['x-initdata'] || req.headers['initdata'] || req.query.initData;

  const { valid, user } = verifyInitData(process.env.BOT_TOKEN, initData);

  if (!valid) {
    return res.status(401).json({ error: 'Invalid initData' });
  }

  req.user = {
    id: String(user?.id || 'unknown'),
    username: user?.username || null,
  };
  req.chatId = String(user?.id || req.user.id); // chat_id = user.id для ЛС с ботом
  next();
}

// ============================================================
// Маршруты
// ============================================================

// GET /api/tasks — список задач текущего пользователя
app.get('/api/tasks', authMiddleware, (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM tasks
     WHERE user_id = ?
     ORDER BY
       is_completed ASC,
       CASE WHEN deadline IS NULL THEN 1 ELSE 0 END,
       deadline ASC`
  ).all(req.user.id);

  // Планируем напоминания для всех задач
  rows.forEach(scheduleReminder);

  res.json(rows);
});

// POST /api/tasks — создать задачу
app.post('/api/tasks', authMiddleware, (req, res) => {
  const { title, deadline } = req.body;

  if (!title?.trim()) {
    return res.status(400).json({ error: 'Title is required' });
  }

  const deadlineUTC = deadline ? new Date(deadline).toISOString() : null;

  const result = db.prepare(
    'INSERT INTO tasks (user_id, chat_id, title, deadline) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, req.chatId, title.trim(), deadlineUTC);

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(
    result.lastInsertRowid
  );

  scheduleReminder(task);
  res.status(201).json(task);
});

// PATCH /api/tasks/:id — обновить статус выполнения
app.patch('/api/tasks/:id', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const { is_completed } = req.body;

  const task = db.prepare(
    'SELECT * FROM tasks WHERE id = ? AND user_id = ?'
  ).get(id, req.user.id);

  if (!task) return res.status(404).json({ error: 'Task not found' });

  db.prepare('UPDATE tasks SET is_completed = ? WHERE id = ?').run(
    is_completed ? 1 : 0,
    id
  );

  // Если выполнено — отменяем таймер
  if (is_completed) {
    const old = timers.get(id);
    if (old) {
      clearTimeout(old);
      timers.delete(id);
    }
  } else {
    // Если сняли отметку — перепланируем
    if (!task.reminder_sent && task.deadline) {
      scheduleReminder({ ...task, is_completed: 0 });
    }
  }

  res.json({ success: true });
});

// DELETE /api/tasks/:id — удалить задачу
app.delete('/api/tasks/:id', authMiddleware, (req, res) => {
  const { id } = req.params;

  const task = db.prepare(
    'SELECT * FROM tasks WHERE id = ? AND user_id = ?'
  ).get(id, req.user.id);

  if (!task) return res.status(404).json({ error: 'Task not found' });

  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);

  // Отменяем таймер
  const old = timers.get(id);
  if (old) {
    clearTimeout(old);
    timers.delete(id);
  }

  res.json({ success: true });
});

// ============================================================
// Запуск
// ============================================================
const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`\n🚀 Server running on port ${PORT}`);
  console.log(`Bot token: ${process.env.BOT_TOKEN ? '✓ set' : '✗ NOT SET (dev mode)'}`);
  console.log(`Database: tasks.db (SQLite / node:sqlite)\n`);
});
