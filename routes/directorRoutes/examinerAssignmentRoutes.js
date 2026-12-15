
const express = require("express");
const router = express.Router();

const {
    getExaminerAssignmentGroups,
    saveExaminerAssignmentDraft,
} = require("../../controllers/directorControllers/examinerAssignmentController");

const {
    authenticateToken,
    requireChairmanPortal,
} = require("../../middleware/authMiddleware");

// ==========================================
// DIRECTOR + APPOINTED FACULTY CHAIRMAN
// ==========================================

// Both Director and appointed faculty Chairman
// can access examiner assignment management.
router.use(authenticateToken, requireChairmanPortal);

// Load examiner assignment data
router.get(
    "/",
    getExaminerAssignmentGroups
);

// Save or update one group's examiner assignment
router.put(
    "/:groupId/draft",
    saveExaminerAssignmentDraft
);

module.exports = router;
