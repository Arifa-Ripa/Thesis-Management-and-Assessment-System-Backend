
const express = require("express");
const router = express.Router();

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

const {
    getCommitteeProposalSessions,
    getCommitteeThesisProposals
} = require("../../controllers/teacherControllers/thesisProposalController");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/sessions", getCommitteeProposalSessions);
router.get("/:sessionId", getCommitteeThesisProposals);

module.exports = router;
