
require("dotenv").config();

const express = require("express");
const cors = require("cors");

const authRoutes = require("./routes/authRoutes");

// ==========================================
// ADMIN ROUTES
// ==========================================

const sessionRoutes = require("./routes/adminRoutes/sessionRoutes");
const studentRoutes = require("./routes/adminRoutes/studentRoutes");
const teacherRoutes = require("./routes/adminRoutes/teacherRoutes");
const profileRoutes = require("./routes/adminRoutes/profileRoutes");
const dashboardRoutes = require("./routes/adminRoutes/dashboardRoutes");
const enrollmentRoutes = require("./routes/adminRoutes/enrollmentRoutes");

// ==========================================
// DIRECTOR ROUTES
// ==========================================

const committeeRoutes = require("./routes/directorRoutes/committeeRoutes");
const submissionPeriodRoutes = require("./routes/directorRoutes/submissionPeriodRoutes");
const proposalRoutes = require("./routes/directorRoutes/proposalRoutes");
const directorProfileRoutes = require("./routes/directorRoutes/profileRoutes");
const examinerAssignmentRoutes = require("./routes/directorRoutes/examinerAssignmentRoutes");
const directorResultsRoutes = require("./routes/directorRoutes/resultsRoutes");
const noticeRoutes = require("./routes/directorRoutes/noticeRoutes");

// ==========================================
// STUDENT ROUTES
// ==========================================

const studentDashboardRoutes = require("./routes/studentRoutes/studentDashboardRoutes");
const studentSubmissionRoutes = require("./routes/studentRoutes/studentSubmissionRoutes");
const studentProfileRoutes = require("./routes/studentRoutes/studentProfileRoutes");
const studentGroupRoutes = require("./routes/studentRoutes/studentGroupRoutes");
const draftSubmissionRoutes = require("./routes/studentRoutes/draftSubmissionRoutes");
const studentMeetingRoutes = require("./routes/studentRoutes/studentMeetingRoutes");
const studentNoticeRoutes = require("./routes/studentRoutes/studentNoticeRoutes");

// ==========================================
// SUPERVISOR ROUTES
// ==========================================

const supervisorProfileRoutes = require("./routes/supervisorRoutes/supervisorProfileRoutes");
const createPostRoutes = require("./routes/supervisorRoutes/createPostRoutes");
const groupsRoutes = require("./routes/supervisorRoutes/groupsRoutes");
const committeeDetailRoutes = require("./routes/supervisorRoutes/committeeRoutes");
const evaluationRoutes = require("./routes/supervisorRoutes/evaluationRoutes");
const supervisorMeetingRoutes = require("./routes/supervisorRoutes/meetingRoutes");
const supervisorNoticeRoutes = require("./routes/supervisorRoutes/noticeRoutes");

// ==========================================
// APP CONFIGURATION
// ==========================================

const app = express();

app.use(
    cors({
        origin: "http://localhost:5173",
    })
);

app.use(express.json({ limit: "1mb" }));

// ==========================================
// AUTHENTICATION
// ==========================================

app.use("/api/auth", authRoutes);

// ==========================================
// ADMIN API ROUTES
// ==========================================

app.use("/api/sessions", sessionRoutes);
app.use("/api/students", studentRoutes);
app.use("/api/teachers", teacherRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/enrollments", enrollmentRoutes);

// ==========================================
// DIRECTOR API ROUTES
// ==========================================

app.use("/api/committees", committeeRoutes);
app.use("/api/submission-periods", submissionPeriodRoutes);
app.use("/api/director/proposals", proposalRoutes);
app.use("/api/director/profile", directorProfileRoutes);
app.use("/api/director/examiner-assignments", examinerAssignmentRoutes);
app.use("/api/director/results", directorResultsRoutes);
app.use("/api/director/notices", noticeRoutes);

// ==========================================
// STUDENT API ROUTES
// ==========================================

app.use("/api/student/dashboard", studentDashboardRoutes);
app.use("/api/student/submissions", studentSubmissionRoutes);
app.use("/api/student-profile", studentProfileRoutes);
app.use("/api/student-groups", studentGroupRoutes);
app.use("/api/student/draft-submissions", draftSubmissionRoutes);
app.use("/api/student", studentMeetingRoutes);
app.use("/api/student/notices", studentNoticeRoutes);


// ==========================================
// SUPERVISOR API ROUTES
// ==========================================

app.use("/api/supervisor/profile", supervisorProfileRoutes);
app.use("/api/supervisor", createPostRoutes);
app.use("/api/supervisor", groupsRoutes);
app.use("/api/supervisor/meetings", supervisorMeetingRoutes);
app.use("/api/supervisor/evaluations", evaluationRoutes);
app.use("/api/supervisor/notices", supervisorNoticeRoutes);

// ==========================================
// TEACHER API ROUTES
// ==========================================

app.use("/api/teacher/committee", committeeDetailRoutes);

// ==========================================
// ROOT ROUTE
// ==========================================

app.get("/", (req, res) => {
    res.json({
        message: "TMAS backend is running.",
    });
});

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
