const express = require("express");

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

const {
  getEvaluationSessions,
  getEvaluationStudents,
  saveEvaluations,
} = require("../../controllers/teacherControllers/evaluationController");

const router = express.Router();

router.use(authenticateToken);

router.get("/sessions", getEvaluationSessions);
router.get("/", getEvaluationStudents);
router.post("/", saveEvaluations);

module.exports = router;