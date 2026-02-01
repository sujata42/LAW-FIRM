const express = require('express');
const path = require('path');
require('dotenv').config();
const session = require('express-session');
const cookieParser = require('cookie-parser');

// Initialize App
const app = express();

/*
|--------------------------------------------------------------------------
| 1. MIDDLEWARE SETUP
|--------------------------------------------------------------------------
*/
// View Engine
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

// Body Parsers (Required for forms and JSON data)
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static Files (CSS, JS, Images)
app.use(express.static(path.join(__dirname, 'public')));

// Cookies & Session
app.use(cookieParser());
app.use(session({
  secret: 'nodedemo', // Change this in production
  resave: false,
  saveUninitialized: true
}));

/*
|--------------------------------------------------------------------------
| 2. ROUTES REGISTRATION
|--------------------------------------------------------------------------
*/

// A. Main Dashboard & Auth (Login, Dashboard, etc.)
app.use('/', require('./routes/route')); 

// B. Document Center (Templates, Versions, Document List)
app.use('/documents', require('./server/routes/documents.routes'));

// C. Filing Workspace (Packs, Checklists, Indexing, Uploads)
app.use('/filing', require('./server/routes/filing.routes'));


// ... existing routes ...
app.use('/filing', require('./server/routes/filing.routes'));

// --- ADD THIS TO FIX THE LINK ---
app.get('/documents/filing/:matterId', (req, res) => {
    res.redirect(`/filing/${req.params.matterId}`);
});

/*
|--------------------------------------------------------------------------
| 3. START SERVER
|--------------------------------------------------------------------------
*/
// ...





/*
|--------------------------------------------------------------------------
| 3. START SERVER
|--------------------------------------------------------------------------
*/
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});