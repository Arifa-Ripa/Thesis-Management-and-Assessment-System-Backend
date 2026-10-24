
const express = require("express");

const {
  listSessions,
  listTeachers,
  listCommittees,
  createCommittee,
  updateCommittee,
} = require("../../controllers/directorControllers/committeeController");

const {
  authenticateToken,
  requireDirector,
} = require("../../middleware/authMiddleware");

const router = express.Router();

router.use(authenticateToken, requireDirector);

router.get("/sessions", listSessions);
router.get("/teachers", listTeachers);
router.get("/", listCommittees);
router.post("/", createCommittee);
router.put("/:id", updateCommittee);

module.exports = router;
