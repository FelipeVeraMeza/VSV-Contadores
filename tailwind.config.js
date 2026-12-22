/** @type {import('tailwindcss').Config} */
module.exports = {
	darkMode: ['class'],
	content: [
		'./pages/**/*.{js,jsx}',
		'./components/**/*.{js,jsx}',
		'./app/**/*.{js,jsx}',
		'./src/**/*.{js,jsx}',
	],
	theme: {
		container: {
			center: true,
			padding: '2rem',
			screens: {
				'2xl': '1400px',
			},
		},
		extend: {
            /* AQUÍ ESTÁ LA MAGIA DE LA LETRA INTER */
            fontFamily: {
                sans: ['Inter', 'system-ui', 'sans-serif'],
            },
			/* NADA BAJO 11,5 px (22-12-2026). En el computador la letra base baja a
			   13-14 px (index.css) y `text-xs` terminaba en 9,75 px. */
			fontSize: {
				xs: ['max(0.75rem, 11.5px)', { lineHeight: '1.35' }],
				sm: ['max(0.875rem, 13px)', { lineHeight: '1.45' }],
			},
			/* EL GRIS QUE NO SE LEÍA (22-12-2026). slate-400 como letra tiene
			   contraste 2,6 sobre blanco (el mínimo legible es 4,5) y había más de
			   mil textos así. Se oscurece solo la LETRA: fondos y bordes no cambian. */
			textColor: { slate: { 400: '#64748b', 500: '#536279' } },
			colors: {
				/* UN SOLO VERDE (22-12-2026): el de la marca (#199b4d). `emerald` y
				   `green` de Tailwind eran dos verdes más, distintos entre sí. El 600
				   es el de los botones: con letra blanca pasa el contraste mínimo. */
				emerald: { 50: '#effaf3', 100: '#d8f3e2', 200: '#b3e6c6', 300: '#80d3a1', 400: '#48b975', 500: '#199b4d', 600: '#15803f', 700: '#126535', 800: '#11512c', 900: '#0e4325', 950: '#062614' },
				green: { 50: '#effaf3', 100: '#d8f3e2', 200: '#b3e6c6', 300: '#80d3a1', 400: '#48b975', 500: '#199b4d', 600: '#15803f', 700: '#126535', 800: '#11512c', 900: '#0e4325', 950: '#062614' },
				border: 'hsl(var(--border))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				primary: {
					DEFAULT: 'hsl(var(--primary))',
					foreground: 'hsl(var(--primary-foreground))',
				},
				secondary: {
					DEFAULT: 'hsl(var(--secondary))',
					foreground: 'hsl(var(--secondary-foreground))',
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))',
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))',
				},
				accent: {
					DEFAULT: 'hsl(var(--accent))',
					foreground: 'hsl(var(--accent-foreground))',
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))',
				},
				card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))',
				},
			},
			borderRadius: {
				lg: 'var(--radius)',
				md: 'calc(var(--radius) - 2px)',
				sm: 'calc(var(--radius) - 4px)',
			},
			keyframes: {
				'accordion-down': {
					from: { height: 0 },
					to: { height: 'var(--radix-accordion-content-height)' },
				},
				'accordion-up': {
					from: { height: 'var(--radix-accordion-content-height)' },
					to: { height: 0 },
				},
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out',
			},
		},
	},
	plugins: [require('tailwindcss-animate')],
};