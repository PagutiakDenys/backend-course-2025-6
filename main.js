// main.js - Фінальна версія з усіма виправленнями та діагностикою

const fs = require('fs'); 
const path = require('path'); 
const { Command } = require('commander'); 
const express = require('express'); 
const multer = require('multer'); 
const cors = require('cors'); 
const crypto = require('crypto'); 
const swaggerUi = require('swagger-ui-express'); 
const swaggerDocument = require('./swagger.json');  

// ====================================================================
//                             ІНІЦІАЛІЗАЦІЯ
// ====================================================================

const program = new Command(); 

program 
    .requiredOption('-h, --host <host>', 'Адреса сервера') 
    .requiredOption('-p, --port <port>', 'Порт сервера', parseInt)
    .requiredOption('-c, --cache <path>', 'Шлях до директорії кешу'); 

program.parse(process.argv); 
const options = program.opts(); 

const host = options.host; 
const port = options.port; 
const cacheDir = path.resolve(options.cache); 
 
if (!fs.existsSync(cacheDir)) { 
  fs.mkdirSync(cacheDir, { recursive: true }); 
} 
 
const app = express(); 
const db = []; // Сховище в пам'яті
 
const storage = multer.diskStorage({ 
  destination: (req, file, cb) => cb(null, cacheDir), 
  filename: (req, file, cb) => cb(null, 
    `${crypto.randomUUID()}${path.extname(file.originalname)}`) 
}); 
const upload = multer({ storage }); 

// ====================================================================
//                             ДОПОМІЖНІ ФУНКЦІЇ
// ====================================================================

const findItem = (id) => db.find(i => i.id === id); 
const findIndex = (id) => db.findIndex(i => i.id === id); 

/**
 * Трансформує внутрішній об'єкт у формат, що вимагається API.
 */
const transformItem = (item) => {
    if (!item) return null;
    return {
        ID: item.id,
        'Inventory Name': item.name,
        Description: item.description,
        // Створюємо повний URL, щоб він працював у Postman/браузері
        Photo_URL: item.photoUrl ? `http://${host}:${port}${item.photoUrl}` : null
    };
};

/**
 * Функція для явної перевірки існування HTML-файлів.
 * *** ЦЕ ВИПРАВЛЕННЯ ДЛЯ ОБСЛУГОВУВАННЯ ФОРМ ***
 */
function serveHtmlForm(res, filename) {
    const filePath = path.join(__dirname, filename);
    console.log(`[DIAGNOSTIC] Attempting to serve file: ${filePath}`);

    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'text/html');
        // Передаємо файл як потік
        fs.createReadStream(filePath).pipe(res);
    } else {
        res.status(404).send(`HTML Form ${filename} Not Found. Please create this file in the project root.`);
    }
}


// ====================================================================
//                               MIDDLEWARE
// ====================================================================

app.use(cors()); 
app.use(express.json()); 
app.use(express.urlencoded({ extended: true })); 

// Залишаємо це для обслуговування Swagger та інших статичних ресурсів
app.use(express.static(__dirname)); 
app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument)); 

// ====================================================================
//                               МАРШРУТИЗАЦІЯ
// ====================================================================

// --- ЯВНІ МАРШРУТИ ДЛЯ HTML-ФОРМ (Обхід express.static) ---
app.get('/RegisterForm.html', (req, res) => serveHtmlForm(res, 'RegisterForm.html'));
app.get('/SearchForm.html', (req, res) => serveHtmlForm(res, 'SearchForm.html'));


// POST /register (Реєстрація)
app.post('/register', upload.single('photo'), (req, res) => { 
  if (!req.body.inventory_name) { 
    return res.status(400).send('"inventory_name" is required (400 Bad Request)'); 
  } 
  
  const id = crypto.randomUUID(); 
  const newItem = { 
    id: id, 
    name: req.body.inventory_name, 
    description: req.body.description || '', 
    photoPath: req.file ? req.file.path : null, 
    photoUrl: req.file ? `/inventory/${id}/photo` : null 
  }; 
  
  db.push(newItem); 
  
  res.status(201).json(transformItem(newItem)); 
}); 
 
// POST /search (Пошук)
app.post('/search', (req, res) => { 
  const item = findItem(req.body.id); 
  if (!item) { 
    return res.status(404).send('Not Found'); 
  } 
  
  let result = transformItem(item); 
  
  // Обробка прапорця has_photo
  if (req.body.has_photo === 'on' && result.Photo_URL) 
  { 
    result.Description = `${result.Description} (Фото: ${result.Photo_URL})`; 
  } 
  
  // ВИПРАВЛЕНО: Статус 200 OK
  res.status(200).json(result); 
}); 
 
// GET /inventory (Список)
app.get('/inventory', (req, res) => { 
  const transformedDb = db.map(transformItem);
  res.status(200).json(transformedDb); 
}); 
 
// Роути, що використовують ID (GET, PUT, DELETE)
app.route('/inventory/:id') 
  .get((req, res) => { 
    const item = findItem(req.params.id); 
    return item ? res.status(200).json(transformItem(item)) : res.status(404).send('Not Found'); 
  }) 
  
  .put((req, res) => { 
    const item = findItem(req.params.id); 
    if (!item) { 
      return res.status(404).send('Not Found'); 
    } 
    
    // Оновлення внутрішніх полів з урахуванням вимаганого формату в JSON тілі
    if (req.body['Inventory Name']) item.name = req.body['Inventory Name']; 
    if (req.body.Description) item.description = req.body.Description; 
    
    res.status(200).json(transformItem(item)); 
  }) 
  
  .delete((req, res) => { 
    const index = findIndex(req.params.id); 
    if (index === -1) { 
      return res.status(404).send('Not Found'); 
    } 
    
    const itemToDelete = db[index];

    // ВИПРАВЛЕНО: Видалення файлу з кешу
    if (itemToDelete.photoPath && fs.existsSync(itemToDelete.photoPath)) 
    { 
        try { fs.unlinkSync(itemToDelete.photoPath); } catch(e) {
            console.error(`Failed to delete file ${itemToDelete.photoPath}:`, e);
        } 
    } 
     
    db.splice(index, 1); 
    
    res.status(200).json({ message: `Inventory item ${req.params.id} deleted successfully` }); 
  }) 
  .all((req, res) => res.status(405).send('Method Not Allowed')); 
 
// Роути для Фото
app.route('/inventory/:id/photo') 
  .get((req, res) => { 
    const item = findItem(req.params.id); 
    if (!item || !item.photoPath || !fs.existsSync(item.photoPath)) { 
      return res.status(404).send('Photo Not Found'); 
    } 
    // Встановлено обов'язковий Content-Type: image/jpeg
    res.setHeader('Content-Type', 'image/jpeg'); 
    res.sendFile(item.photoPath); 
  }) 
  
  .put(upload.single('photo'), (req, res) => { 
    const item = findItem(req.params.id); 
    if (!item) { 
      return res.status(404).send('Not Found'); 
    } 
    if (!req.file) { 
      return res.status(400).send('File not uploaded'); 
    } 
    
    // Видаляємо старий файл
    if (item.photoPath && fs.existsSync(item.photoPath)) 
    { 
        try { fs.unlinkSync(item.photoPath); } catch(e) {} 
    } 
     
    item.photoPath = req.file.path; 
    item.photoUrl = `/inventory/${item.id}/photo`; 
    
    res.status(200).json(transformItem(item)); 
  }) 
  .all((req, res) => res.status(405).send('Method Not Allowed')); 
 
// Обробник 404 (загальний)
app.use((req, res) => { 
  res.status(404).send('404 - Endpoint Not Found'); 
}); 
 
// Запуск сервера
app.listen(port, host, () => { 
  console.log(`Сервер запущено: http://${host}:${port}`); 
  console.log(`Документація Swagger: http://${host}:${port}/docs`); 
  console.log(`Директорія кешу: ${cacheDir}`); 
});