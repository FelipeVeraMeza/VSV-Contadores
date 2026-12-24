// ============================================================================
// ✍️ EDITOR CON FORMATO — negrita, listas y enlaces, sin librerías
// ----------------------------------------------------------------------------
// POR QUÉ NO SE INSTALÓ UNA LIBRERÍA
// Los editores de verdad (TipTap, Quill, Lexical) traen entre 5 y 15 paquetes
// y un modelo de documento propio. Lo que este correo necesita es negrita,
// cursiva, listas, color y enlaces: `contentEditable` del navegador ya hace
// eso, y lo que sale es HTML directo, que es justo lo que se guarda y se manda.
//
// SÍ, `document.execCommand` ESTÁ MARCADO COMO OBSOLETO
// Y aun así lo soportan todos los navegadores, y no hay reemplazo estándar: la
// alternativa es manipular `Range` a mano, que es reescribir un editor entero.
// Está aislado en la función `cmd` de acá abajo; el día que exista un
// reemplazo, se cambia en un solo lugar.
//
// LO QUE NO TIENE, A PROPÓSITO
//   · imágenes, donde el envío no las soporta (responder un correo). Con
//     `conImagenes` sí hay botón, y también se pueden pegar o arrastrar: el
//     servidor las manda como adjunto en línea (lib/correoImagenes.js).
//     Hasta el 24-12-2026 no había botón pero el navegador igual dejaba
//     arrastrar una: se veía en pantalla y el cliente recibía el correo en
//     blanco. La regla ahora es que lo que no se puede enviar no se queda en el
//     editor.
//   · tipografía — el correo la define en su envoltorio, y un `font-family` por
//     párrafo se ve distinto en cada cliente de correo.
//
// PEGAR VA COMO TEXTO PELADO, TAMBIÉN A PROPÓSITO: pegar desde Word o desde una
// página arrastra estilos que el saneo del servidor va a borrar igual. Mejor
// que se note al pegar y no al recibir el correo.
// ============================================================================
import React, { useRef, useEffect, useImperativeHandle, forwardRef, useState } from 'react';
import {
    Bold, Italic, Underline, List, ListOrdered, Link2, Undo2, Redo2,
    AlignLeft, AlignCenter, AlignRight, Eraser, Palette, ImagePlus, Loader2,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { esImagenData } from '@/lib/correoImagenes';
import { prepararImagen } from '@/lib/imagenNavegador';

const COLORES = [
    ['#1f2937', 'Negro'], ['#199b4d', 'Verde'], ['#b45309', 'Ámbar'],
    ['#dc2626', 'Rojo'], ['#2563eb', 'Azul'], ['#6b7280', 'Gris'],
];

const Boton = ({ onClick, title, activo, children }) => (
    <button
        type="button"
        title={title}
        // Sin esto, al pulsar el botón el cursor se va del texto y el formato se
        // aplica a la nada. Evitando que tome el foco, la selección se conserva.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`h-7 w-7 flex items-center justify-center rounded-md transition-colors ${
            activo ? 'bg-emerald-500/15 text-emerald-700' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
        }`}>
        {children}
    </button>
);

const Separador = () => <span className="w-px h-4 bg-[#efe8dd] mx-0.5" />;

const esArchivoImagen = (f) => /^image\//.test(f?.type || '');

const EditorRico = forwardRef(({ value, onChange, placeholder = '', minAlto = 260, conImagenes = false }, ref) => {
    const caja = useRef(null);
    // Lo último que emitimos. Sirve para no volver a escribir el HTML dentro
    // del div mientras la persona escribe: hacerlo le mandaría el cursor al
    // principio en cada tecla.
    // Parte en null (30-11-2026, auditoría 03-10): partía con `value`, así que
    // si el editor se montaba CON texto el efecto creía que ya estaba escrito y
    // el div quedaba vacío. Con null, el primer efecto siempre lo escribe.
    const ultimoHtml = useRef(null);
    const rango = useRef(null);
    const [paleta, setPaleta] = useState(false);
    const [vacio, setVacio] = useState(!value);
    const entradaImagen = useRef(null);
    const [poniendoImagen, setPoniendoImagen] = useState(false);
    const estaVacio = () => !caja.current?.textContent.trim() && !caja.current?.querySelector('img');

    useEffect(() => {
        if (!caja.current) return;
        if ((value || '') !== ultimoHtml.current) {
            caja.current.innerHTML = value || '';
            ultimoHtml.current = value || '';
            setVacio(estaVacio());
            if (revisarImagenes()) emitir();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value]);

    const emitir = () => {
        revisarImagenes();
        const html = caja.current?.innerHTML || '';
        ultimoHtml.current = html;
        setVacio(estaVacio());
        onChange?.(html);
    };

    // Toda imagen que llegue al editor pasa por acá, venga de donde venga
    // (arrastrada, un HTML subido, una plantilla). `width` marca las que ya están
    // listas; las demás se achican, y las que no se pueden enviar se sacan.
    const revisarImagenes = () => {
        const pendientes = [...(caja.current?.querySelectorAll('img') || [])].filter((i) => !(conImagenes && i.hasAttribute('width') && esImagenData(i.getAttribute('src'))));
        let fuera = 0;
        for (const img of pendientes) {
            if (!conImagenes || !esImagenData(img.getAttribute('src'))) { img.remove(); fuera++; continue; }
            if (img.dataset.preparando) continue;
            img.dataset.preparando = '1';
            prepararImagen(img.getAttribute('src'))
                .then(({ data, ancho }) => { img.src = data; img.setAttribute('width', ancho); img.removeAttribute('data-preparando'); })
                .catch(() => img.remove())
                .finally(() => { if (caja.current?.isConnected) emitir(); });
        }
        if (fuera) {
            toast({
                variant: 'destructive',
                title: fuera === 1 ? 'Se quitó una imagen' : `Se quitaron ${fuera} imágenes`,
                description: conImagenes
                    ? 'Venía de otra página y no le llegaría al cliente. Guárdala en tu equipo y agrégala con el botón de imagen.'
                    : 'En este mensaje no se pueden poner imágenes.',
            });
        }
        return fuera;
    };

    const ponerArchivos = async (archivos) => {
        if (!conImagenes) {
            toast({ variant: 'destructive', title: 'Acá no se pueden poner imágenes', description: 'En este mensaje solo va texto.' });
            return;
        }
        setPoniendoImagen(true);
        for (const archivo of archivos) {
            try {
                const { data, ancho } = await prepararImagen(archivo);
                restaurar();
                document.execCommand('insertHTML', false, `<img src="${data}" alt="" width="${ancho}"><p><br></p>`);
                recordar();
            } catch (e) {
                toast({ variant: 'destructive', title: `No se pudo poner «${archivo.name || 'la imagen'}»`, description: e.message });
            }
        }
        setPoniendoImagen(false);
        emitir();
    };

    // Dónde estaba el cursor. Lo necesita «Insertar variable», que vive FUERA
    // del editor: al pulsarlo el foco se pierde de verdad y sin esto la marca
    // aterrizaría al final del texto en vez de donde estabas escribiendo.
    const recordar = () => {
        const sel = window.getSelection();
        if (sel?.rangeCount && caja.current?.contains(sel.anchorNode)) {
            rango.current = sel.getRangeAt(0).cloneRange();
        }
    };

    const restaurar = () => {
        caja.current?.focus();
        const sel = window.getSelection();
        if (rango.current && sel && caja.current?.contains(rango.current.startContainer)) {
            sel.removeAllRanges();
            sel.addRange(rango.current);
        }
    };

    // El único punto de todo el archivo que habla con la API obsoleta.
    const cmd = (comando, valor = null) => {
        caja.current?.focus();
        try { document.execCommand('styleWithCSS', false, false); } catch { /* da igual */ }
        document.execCommand(comando, false, valor);
        emitir();
    };

    useImperativeHandle(ref, () => ({
        insertar: (texto) => {
            restaurar();
            document.execCommand('insertText', false, texto);
            emitir();
        },
        insertarHtml: (html) => { restaurar(); document.execCommand('insertHTML', false, html); emitir(); },
        enfocar: () => caja.current?.focus(),
    }));

    const ponerEnlace = () => {
        const url = window.prompt('¿A qué dirección apunta el enlace?', 'https://');
        if (!url) return;
        // El servidor solo deja pasar http, https y mailto; se avisa acá para
        // que no se pierda el enlace en silencio al guardar.
        if (!/^(https?:\/\/|mailto:)/i.test(url.trim())) {
            window.alert('El enlace tiene que empezar con https://, http:// o mailto:');
            return;
        }
        cmd('createLink', url.trim());
    };

    const ponerBloque = (tipo) => {
        restaurar();
        const limpio = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
        if (tipo === 'separador') return cmd('insertHTML', '<hr><p><br></p>');
        if (tipo === 'destacado') return cmd('insertHTML', '<p style="background-color:#ecfdf3;font-weight:600">Escribe aquí lo más importante</p><p><br></p>');
        if (tipo !== 'boton') return undefined;
        const texto = window.prompt('¿Qué dice el botón?', 'Ver más'); if (!texto) return undefined;
        const url = window.prompt('¿A qué dirección lleva?', 'https://'); if (!url) return undefined;
        if (!/^https:\/\/.+\..+/i.test(url.trim())) return window.alert('La dirección tiene que empezar con https://');
        restaurar();
        return cmd('insertHTML', `<p><a href="${limpio(url.trim())}" style="background-color:#178a3d;color:#ffffff">${limpio(texto)}</a></p><p><br></p>`);
    };

    const pegarPlano = (e) => {
        e.preventDefault();
        const datos = e.clipboardData || window.clipboardData;
        const texto = datos.getData('text/plain');
        // Una captura copiada no trae texto. Desde Word o Excel vienen las dos
        // cosas, y ahí lo que se quiere es el texto.
        const imagenes = [...(datos.files || [])].filter(esArchivoImagen);
        if (imagenes.length && !texto) { recordar(); ponerArchivos(imagenes); return; }
        document.execCommand('insertText', false, texto);
        emitir();
    };

    // Al hacer clic sobre una imagen el navegador enfoca el editor pero deja el
    // cursor donde estaba, incluso fuera: se escribía y no aparecía nada.
    const cursorTrasImagen = (e) => {
        if (e.target.tagName !== 'IMG') return;
        const r = document.createRange();
        r.setStartAfter(e.target); r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(r);
        recordar();
    };

    // Soltar un archivo sobre el editor: sin esto, el navegador ABRE la imagen y se
    // pierde el correo a medio escribir.
    const soltar = (e) => {
        const archivos = [...(e.dataTransfer?.files || [])];
        if (!archivos.length) return;
        e.preventDefault();
        const punto = document.caretRangeFromPoint?.(e.clientX, e.clientY);
        if (punto && caja.current?.contains(punto.startContainer)) rango.current = punto;
        const imagenes = archivos.filter(esArchivoImagen);
        if (imagenes.length) ponerArchivos(imagenes);
        else toast({ variant: 'destructive', title: 'Eso no es una imagen', description: 'Los demás archivos van en «Adjuntos».' });
    };

    // `overflow-hidden` NO va en el marco de abajo: anula el `sticky` de la barra
    // de formato —un ancestro con overflow recortado se convierte en el contenedor
    // de desplazamiento y el sticky deja de pegarse—. Se usa `isolate`, y la barra
    // lleva su propio `rounded-t-xl` para que la esquina siga limpia.
    return (
        <div className="border border-[#efe8dd] rounded-xl isolate bg-white focus-within:border-emerald-500/60 transition-colors">
            {/* ── barra de formato ──
                Queda PEGADA ARRIBA mientras se escribe. Ahora que el editor crece
                con el texto en vez de scrollear por dentro, un correo largo dejaba
                la barra fuera de la pantalla: para poner una palabra en negrita
                había que subir, marcar y volver a bajar. `sticky` la mantiene a la
                vista sin sacarla del flujo. */}
            <div className="sticky top-0 z-10 flex items-center gap-0.5 px-2 py-1.5 border-b border-[#efe8dd] bg-slate-50 rounded-t-xl flex-wrap relative shadow-[0_1px_0_0_rgba(0,0,0,0.03)]">
                <Boton onClick={() => cmd('undo')} title="Deshacer"><Undo2 size={14} /></Boton>
                <Boton onClick={() => cmd('redo')} title="Rehacer"><Redo2 size={14} /></Boton>
                <Separador />
                <Boton onClick={() => cmd('bold')} title="Negrita"><Bold size={14} /></Boton>
                <Boton onClick={() => cmd('italic')} title="Cursiva"><Italic size={14} /></Boton>
                <Boton onClick={() => cmd('underline')} title="Subrayado"><Underline size={14} /></Boton>
                <Separador />
                <Boton onClick={() => setPaleta(v => !v)} title="Color del texto" activo={paleta}>
                    <Palette size={14} />
                </Boton>
                {paleta && (
                    <div className="absolute top-full left-0 mt-1 z-20 flex gap-1 p-2 bg-white border border-[#efe8dd] rounded-xl shadow-lg">
                        {COLORES.map(([hex, nombre]) => (
                            <button key={hex} type="button" title={nombre}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => { cmd('foreColor', hex); setPaleta(false); }}
                                className="w-5 h-5 rounded-full border border-black/10 hover:scale-110 transition-transform"
                                style={{ background: hex }} />
                        ))}
                    </div>
                )}
                <Separador />
                <Boton onClick={() => cmd('insertUnorderedList')} title="Viñetas"><List size={14} /></Boton>
                <Boton onClick={() => cmd('insertOrderedList')} title="Numerada"><ListOrdered size={14} /></Boton>
                <Separador />
                <Boton onClick={() => cmd('justifyLeft')} title="Izquierda"><AlignLeft size={14} /></Boton>
                <Boton onClick={() => cmd('justifyCenter')} title="Centrado"><AlignCenter size={14} /></Boton>
                <Boton onClick={() => cmd('justifyRight')} title="Derecha"><AlignRight size={14} /></Boton>
                <Separador />
                <Boton onClick={ponerEnlace} title="Insertar enlace"><Link2 size={14} /></Boton>
                {conImagenes && (
                    <>
                        <input ref={entradaImagen} type="file" accept="image/*" multiple className="hidden" data-testid="imagen-correo"
                            onChange={(e) => { const a = [...e.target.files]; e.target.value = ''; if (a.length) ponerArchivos(a); }} />
                        <button type="button" disabled={poniendoImagen} title="Poner una imagen dentro del correo (PNG o JPG)"
                            onMouseDown={(e) => { e.preventDefault(); recordar(); }} onClick={() => entradaImagen.current?.click()}
                            className="h-7 px-2 inline-flex items-center gap-1 rounded-md text-xs font-semibold text-emerald-700 hover:bg-emerald-500/10 disabled:opacity-50">
                            {poniendoImagen ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />} Imagen
                        </button>
                    </>
                )}
                <select aria-label="Insertar un bloque" title="Insertar un bloque" value="" onMouseDown={recordar} onChange={(e) => ponerBloque(e.target.value)}
                    className="h-7 text-xs text-slate-600 bg-transparent border border-[#efe8dd] rounded-md px-1">
                    <option value="">Bloque</option><option value="boton">Botón</option><option value="destacado">Texto destacado</option><option value="separador">Línea</option>
                </select>
                <Boton onClick={() => cmd('removeFormat')} title="Quitar formato"><Eraser size={14} /></Boton>
            </div>

            {/* ── el texto ── */}
            <div className="relative">
                {vacio && placeholder && (
                    <p className="absolute top-3 left-3 text-xs text-slate-300 pointer-events-none whitespace-pre-line">
                        {placeholder}
                    </p>
                )}
                {/* EL EDITOR CRECE, NO SCROLLEA POR DENTRO.

                    Antes tenía `maxHeight: 460` y `overflow-y-auto`, así que al
                    pasar de esa altura le salía SU PROPIA barra de scroll —dentro
                    del panel de redactar, que ya scrollea—. Dos barras anidadas a
                    pocos píxeles una de otra: la rueda del mouse mueve una u otra
                    según dónde esté el puntero, el texto se escapa mientras se
                    escribe y hay que perseguirlo. Es el «desplazamiento poco
                    amigable» que reportó la tarea MEJORAR INTERFAZ.

                    Sin tope, el editor crece con el texto y scrollea UNA sola
                    superficie: la del panel. */}
                <div
                    ref={caja}
                    contentEditable
                    suppressContentEditableWarning
                    onInput={emitir}
                    onBlur={() => { recordar(); emitir(); }}
                    onKeyUp={recordar}
                    onMouseUp={recordar}
                    onClick={cursorTrasImagen}
                    onPaste={pegarPlano}
                    onDragOver={(e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); }}
                    onDrop={soltar}
                    className="px-3 py-3 text-xs text-slate-800 leading-relaxed outline-none
                               [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5
                               [&_a]:text-emerald-700 [&_a]:underline [&_p]:mb-2 [&_img]:mx-auto"
                    style={{ minHeight: minAlto }}
                />
            </div>
        </div>
    );
});

EditorRico.displayName = 'EditorRico';
export default EditorRico;
