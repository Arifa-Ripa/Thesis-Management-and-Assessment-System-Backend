
const express = require("express");
const studentController = require("../controllers/studentController");
const {
  authenticateToken,
  requireAdmin,
} = require("../middleware/authMiddleware");

const router = express.Router();

// Admin-only student account management.
router.get(
  "/sessions",
  authenticateToken,
  requireAdmin,
  studentController.getSessions
);

router.get(
  "/",
  authenticateToken,
  requireAdmin,
  studentController.getStudents
);

router.post(
  "/",
  authenticateToken,
  requireAdmin,
  studentController.createStudents
);

router.put(
  "/:id",
  authenticateToken,
  requireAdmin,
  studentController.updateStudent
);

router.post(
  "/:id/reset-password",
  authenticateToken,
  requireAdmin,
  studentController.resetStudentPassword
);

router.delete(
  "/:id",
  authenticateToken,
  requireAdmin,
  studentController.deleteStudent
);

// Student-only password change.
// This route uses the logged-in student's identity, not a user ID
// supplied in the request body.
router.post(
  "/change-password",
  authenticateToken,
  studentController.changeOwnPassword
);

module.exports = router;
