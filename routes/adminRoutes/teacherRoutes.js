
const express = require("express");
const router = express.Router();

const teacherController = require("../../controllers/adminControllers/teacherController");
const {
  authenticateToken,
  requireAdmin,
} = require("../../middleware/authMiddleware");


router.use(authenticateToken, requireAdmin);

router.get("/counts", teacherController.getTeacherCounts);
router.get("/", teacherController.getTeachers);
router.post("/", teacherController.createTeacher);
router.post("/external", teacherController.createExternalTeacher);
router.put("/:id", teacherController.updateTeacher);
router.patch("/:id/reset-password", teacherController.resetTeacherPassword);
router.delete("/:id", teacherController.deleteTeacher);

module.exports = router;
