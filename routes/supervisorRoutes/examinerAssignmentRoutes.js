
const express = require("express");
const router = express.Router();

const {
    getMyExaminerAssignments,
} = require("../../controllers/teacherControllers/examinerAssignmentController");

const {
    authenticateToken,
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);

router.get("/", getMyExaminerAssignments);

module.exports = router;
