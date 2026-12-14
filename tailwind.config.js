/** @type {import('tailwindcss').Config} */
export default {
	darkMode: 'class',
	content: ['./index.html', './index.tsx', './src/**/*.{ts,tsx}'],
	theme: {
		extend: {
			colors: {
				gray: {
					850: '#1f2937',
					900: '#111827',
					950: '#030712'
				}
			},
			animation: {
				'spin-slow': 'spin 3s linear infinite',
				fadeIn: 'fadeIn 0.3s ease-out forwards'
			},
			keyframes: {
				fadeIn: {
					'0%': { opacity: '0', transform: 'translateY(10px)' },
					'100%': { opacity: '1', transform: 'translateY(0)' }
				}
			}
		}
	},
	plugins: []
}
