// Escribe el .htaccess de la app dentro de dist-octopus/ (06-11-2026).
// Lo corre `npm run build:octopus` después de `vite build --base=/octopus/`.
// Lo que queda en dist-octopus/ se sube TAL CUAL a public_html/octopus/ del
// cPanel de simple-pyme.cl, con el .htaccess incluido (es un archivo oculto:
// en el Administrador de archivos hay que activar "Mostrar archivos ocultos").
import { writeFileSync, existsSync } from 'node:fs';

const DESTINO = 'dist-octopus';
if (!existsSync(`${DESTINO}/index.html`)) {
  console.error(`No está ${DESTINO}/index.html: corre primero vite build.`);
  process.exit(1);
}

const htaccess = `# App de VSV bajo simple-pyme.cl/octopus/ — generado por npm run build:octopus.
# No editar en el cPanel: se reemplaza con cada subida.
# Tener RewriteEngine aquí hace que no se apliquen las reglas del .htaccess de
# la raíz (el sitio de marketing) dentro de esta carpeta.
DirectoryIndex index.html
RewriteEngine On
RewriteBase /octopus/

# Lo que existe (los JS, CSS e imágenes de assets/) se sirve tal cual.
RewriteCond %{REQUEST_FILENAME} -f [OR]
RewriteCond %{REQUEST_FILENAME} -d
RewriteRule ^ - [L]

# Cualquier otra ruta (/octopus/login, /octopus/dashboard...) es de la app.
RewriteRule ^ index.html [L]

<IfModule mod_headers.c>
  # Los archivos de assets/ llevan un hash en el nombre: se pueden guardar un año.
  <FilesMatch "\\.(js|css|woff2?|png|jpe?g|svg|webp|ico)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </FilesMatch>
  # index.html no: si no, el navegador seguiría pidiendo una versión vieja.
  <FilesMatch "^index\\.html$">
    Header set Cache-Control "no-cache"
  </FilesMatch>
</IfModule>
`;

writeFileSync(`${DESTINO}/.htaccess`, htaccess, 'utf8');
console.log(`Listo: ${DESTINO}/ con .htaccess. Súbelo a public_html/octopus/.`);
