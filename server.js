require("dotenv").config();

const express = require("express");
const cors = require("cors");

const app = express();


app.use(
    cors({
        origin: "http://localhost:5173",
    })
);

app.use(express.json({ limit: "1mb" }));


const authRoutes = require("./routes/authRoutes");


// Admin Routes


const sessionRoutes = require("./routes/adminRoutes/sessionRoutes");
const studentRoutes = require("./routes/adminRoutes/studentRoutes");
const teacherRoutes = require("./routes/adminRoutes/teacherRoutes");
const profileRoutes = require("./routes/adminRoutes/profileRoutes");
const dashboardRoutes = require("./routes/adminRoutes/dashboardRoutes");
const enrollmentRoutes = require("./routes/adminRoutes/enrollmentRoutes");


// Director Routes


const committeeRoutes = require("./routes/directorRoutes/committeeRoutes");
const submissionPeriodRoutes = require("./routes/directorRoutes/submissionPeriodRoutes");
const proposalRoutes = require("./routes/directorRoutes/proposalRoutes");
const directorProfileRoutes = require("./routes/directorRoutes/profileRoutes");
const examinerAssignmentRoutes = require("./routes/directorRoutes/examinerAssignmentRoutes");


// Student Routes

const studentDashboardRoutes = require("./routes/studentRoutes/studentDashboardRoutes");
const studentSubmissionRoutes = require("./routes/studentRoutes/studentSubmissionRoutes");
const studentProfileRoutes = require("./routes/studentRoutes/studentProfileRoutes");
const studentGroupRoutes = require("./routes/studentRoutes/studentGroupRoutes");
const draftSubmissionRoutes = require("./routes/studentRoutes/draftSubmissionRoutes");
const studentMeetingRoutes = require("./routes/studentRoutes/studentMeetingRoutes");

// Supervisor Routes

const supervisorProfileRoutes = require("./routes/supervisorRoutes/supervisorProfileRoutes");
const createPostRoutes = require("./routes/supervisorRoutes/createPostRoutes");
const groupsRoutes = require("./routes/supervisorRoutes/groupsRoutes");
const committeeDetailRoutes = require("./routes/supervisorRoutes/committeeRoutes");
const teacherExaminerAssignmentRoutes = require("./routes/supervisorRoutes/examinerAssignmentRoutes");



app.use("/api/auth", authRoutes);


// Admin API
app.use("/api/sessions", sessionRoutes);
app.use("/api/students", studentRoutes);
app.use("/api/teachers", teacherRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/enrollments", enrollmentRoutes);


// Director API
app.use("/api/committees", committeeRoutes);
app.use("/api/submission-periods", submissionPeriodRoutes);
app.use("/api/director/proposals", proposalRoutes);
app.use("/api/director/profile", directorProfileRoutes);

app.use(
    "/api/director/examiner-assignments",
    examinerAssignmentRoutes
);


// Student API
app.use("/api/student/dashboard", studentDashboardRoutes);
app.use("/api/student/submissions", studentSubmissionRoutes);
app.use("/api/student-profile", studentProfileRoutes);
app.use("/api/student-groups", studentGroupRoutes);
app.use("/api/student/draft-submissions", draftSubmissionRoutes);
app.use("/api/student", studentMeetingRoutes);


app.use("/api/supervisor/profile", supervisorProfileRoutes);
app.use("/api/supervisor", createPostRoutes);
app.use("/api/supervisor", groupsRoutes);

app.use("/api/teacher/committee", committeeDetailRoutes);

app.use(
    "/api/supervisor/examiner-assignments",
    teacherExaminerAssignmentRoutes
);



app.get("/", (req, res) => {
    res.json({
        success: true,
        message: "TMAS backend is running.",
    });
});



app.use("/api", (req, res) => {
    res.status(404).json({
        success: false,
        message: "API endpoint not found.",
    });
});


app.use((err, req, res, next) => {
    console.error("Server Error:", err);

    res.status(err.status || 500).json({
        success: false,
        message: err.message || "Internal server error.",
    });
});



const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
