const express = require("express");
const db = require("../db/database");
const router = express.Router();

router.get("/", (req, res) => {
  const { area_id } = req.query;
  let sql = `
    SELECT rt.*, a.name as area_name
    FROM restoration_tasks rt
    LEFT JOIN areas a ON rt.area_id = a.id
  `;
  const params = [];
  if (area_id) {
    sql += " WHERE rt.area_id = ?";
    params.push(area_id);
  }
  sql += " ORDER BY rt.id DESC";
  const tasks = db.prepare(sql).all(...params);
  res.json(tasks);
});

router.get("/:id", (req, res) => {
  const task = db
    .prepare(
      `
    SELECT rt.*, a.name as area_name
    FROM restoration_tasks rt
    LEFT JOIN areas a ON rt.area_id = a.id
    WHERE rt.id = ?
  `,
    )
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  res.json(task);
});

router.get("/:id/observations", (req, res) => {
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  const observations = db
    .prepare(
      `
    SELECT * FROM survival_observations WHERE task_id = ? ORDER BY observation_date
  `,
    )
    .all(req.params.id);
  res.json(observations);
});

router.post("/", (req, res) => {
  const {
    area_id,
    tree_species,
    quantity,
    plant_date,
    maintenance_team,
    survival_threshold,
    parent_task_id,
    is_replant,
  } = req.body;
  if (
    !area_id ||
    !tree_species ||
    !quantity ||
    !plant_date ||
    !maintenance_team
  ) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  try {
    const info = db
      .prepare(
        `
      INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, survival_threshold, parent_task_id, is_replant)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        area_id,
        tree_species,
        quantity,
        plant_date,
        maintenance_team,
        survival_threshold || 85,
        parent_task_id || null,
        is_replant || 0,
      );
    const task = db
      .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
      .get(info.lastInsertRowid);
    res.status(201).json(task);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/observations", (req, res) => {
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  const { observation_date, survival_rate, notes } = req.body;
  if (
    !observation_date ||
    survival_rate === undefined ||
    survival_rate === null
  ) {
    return res.status(400).json({ error: "缺少必填字段" });
  }

  const insertInfo = db
    .prepare(
      `
    INSERT INTO survival_observations (task_id, observation_date, survival_rate, notes)
    VALUES (?, ?, ?, ?)
  `,
    )
    .run(req.params.id, observation_date, survival_rate, notes || "");

  const recent = db
    .prepare(
      `
    SELECT survival_rate FROM survival_observations
    WHERE task_id = ? ORDER BY observation_date DESC LIMIT 3
  `,
    )
    .all(req.params.id);

  let triggerReplant = false;
  if (recent.length >= 3) {
    triggerReplant = recent.every(
      (r) => r.survival_rate < task.survival_threshold,
    );
  }

  let replantInfo = null;
  if (triggerReplant) {
    const existingReplant = db
      .prepare(
        `
      SELECT * FROM restoration_tasks
      WHERE parent_task_id = ? AND is_replant = 1 AND status != '已完成'
    `,
      )
      .get(task.id);
    if (!existingReplant) {
      const targetAlive = Math.ceil(
        (task.quantity * task.survival_threshold) / 100,
      );
      const currentAlive = Math.ceil((task.quantity * survival_rate) / 100);
      const shortfall = targetAlive - currentAlive;
      const replantQty = Math.max(shortfall, Math.ceil(task.quantity * 0.1));
      const today = new Date().toISOString().slice(0, 10);
      const info2 = db
        .prepare(
          `
        INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, survival_threshold, parent_task_id, is_replant, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, '进行中')
      `,
        )
        .run(
          task.area_id,
          task.tree_species,
          replantQty,
          today,
          task.maintenance_team,
          task.survival_threshold,
          task.id,
        );
      replantInfo = db
        .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
        .get(info2.lastInsertRowid);
    }
  }

  const obs = db
    .prepare("SELECT * FROM survival_observations WHERE id = ?")
    .get(insertInfo.lastInsertRowid);

  res.status(201).json({
    observation: obs,
    triggered_replant: triggerReplant,
    replant_task: replantInfo,
  });
});

router.put("/:id", (req, res) => {
  const { status } = req.body;
  const existing = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "任务不存在" });
  db.prepare("UPDATE restoration_tasks SET status = ? WHERE id = ?").run(
    status || existing.status,
    req.params.id,
  );
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  res.json(task);
});

router.delete("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "任务不存在" });
  db.prepare("DELETE FROM restoration_tasks WHERE id = ?").run(req.params.id);
  res.json({ message: "删除成功" });
});

module.exports = router;
