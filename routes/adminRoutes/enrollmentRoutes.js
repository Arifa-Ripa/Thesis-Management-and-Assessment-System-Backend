
const express = require("express");
const router = express.Router();

const enrollmentController = require("../../controllers/adminControllers/enrollmentController");

const {
  authenticateToken,
  requireAdmin,
} = require("../../middleware/authMiddleware");

router.use(authenticateToken, requireAdmin);

router.get("/sessions", enrollmentController.getSessions);
router.get("/students", enrollmentController.searchDropStudents);
router.get("/", enrollmentController.getEnrollments);

router.post("/", enrollmentController.createEnrollment);
router.post("/drop", enrollmentController.createDropEnrollments);

module.exports = router;
