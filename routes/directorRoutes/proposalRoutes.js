
const express = require("express");
const router = express.Router();

const {
    getSessions,
    getTeachers,
    getProposals,
    updateProposal,
    finalizeProposals,
} = require("../../controllers/directorControllers/proposalController");

const {
    authenticateToken,
    requireDirector,
} = require("../../middleware/authMiddleware");

router.use(authenticateToken, requireDirector);

router.get("/sessions", getSessions);

router.get("/teachers", getTeachers);

router.get("/", getProposals);

router.patch("/:id", updateProposal);

router.post(
    "/sessions/:sessionId/finalize",
    finalizeProposals
);

module.exports = router;
