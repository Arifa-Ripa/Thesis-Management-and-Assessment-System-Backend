
const express = require("express");
const router = express.Router();

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

const {
    getEvaluationSessions,
    getEvaluationStudents,
    saveEvaluations
} = require("../../controllers/teacherControllers/evaluationController");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/sessions", getEvaluationSessions);
router.get("/", getEvaluationStudents);
router.post("/", saveEvaluations);

module.exports = router;
