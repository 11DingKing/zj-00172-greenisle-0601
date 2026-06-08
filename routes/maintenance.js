const express = require("express");
const router = express.Router();
const MaintenanceOperationProcessor = require("../services/maintenanceProcessor");

router.get("/", (req, res) => {
  const ops = MaintenanceOperationProcessor.list(req.query);
  res.json(ops);
});

router.get("/:id", (req, res) => {
  const op = MaintenanceOperationProcessor.getById(req.params.id);
  if (!op) return res.status(404).json({ error: "作业记录不存在" });
  res.json(op);
});

router.post("/", (req, res) => {
  try {
    const op = MaintenanceOperationProcessor.create(req.body);
    res.status(201).json(op);
  } catch (err) {
    if (err.message === "缺少必填字段" || err.message.startsWith("作业类型无效")) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", (req, res) => {
  try {
    const op = MaintenanceOperationProcessor.update(req.params.id, req.body);
    if (!op) return res.status(404).json({ error: "作业记录不存在" });
    res.json(op);
  } catch (err) {
    if (err.message === "作业类型无效") {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", (req, res) => {
  const result = MaintenanceOperationProcessor.remove(req.params.id);
  if (!result) return res.status(404).json({ error: "作业记录不存在" });
  res.json(result);
});

module.exports = router;
