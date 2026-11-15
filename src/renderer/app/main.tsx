import { createRoot } from 'react-dom/client'

const copy = { title: 'VK Music', status: 'Приложение запущено' }
const root = document.getElementById('root')

if (!root) {
  throw new Error('Missing renderer root')
}

createRoot(root).render(
  <main>
    <h1>{copy.title}</h1>
    <p>{copy.status}</p>
  </main>,
)
