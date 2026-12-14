const express = require("express");
const router = express.Router();

const {
    getAssignedGroups,
    getSubmissionPosts,
    createSubmissionPost,
    updateSubmissionPost,
    deleteSubmissionPost,
    toggleSubmissionPostStatus,
    getSupervisorSessions
} = require("../../controllers/teacherControllers/createPostController");

const {
    saveSubmissionFeedback
} = require("../../controllers/teacherControllers/submissionFeedbackController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/groups", getAssignedGroups);
router.get("/posts", getSubmissionPosts);
router.get("/sessions", getSupervisorSessions);

router.post("/posts", createSubmissionPost);
router.put("/posts/:postId", updateSubmissionPost);
router.delete("/posts/:postId", deleteSubmissionPost);

router.patch(
    "/posts/:postId/status",
    toggleSubmissionPostStatus
);

// SAVE OR UPDATE FEEDBACK FOR A SUBMITTED DRAFT
router.post(
    "/submissions/:submissionId/feedback",
    saveSubmissionFeedback
);

module.exports = router;