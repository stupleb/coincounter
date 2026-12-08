import { stdin, stdout } from 'node:process'
import { hashPassword, Password } from './auth.ts'
import { dataPath, openData } from './db.ts'

// Reads a line from the terminal without echoing it.
const ask = (question: string) =>
  new Promise<string>(resolve => {
    let value = ''

    const read = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') process.exit(130)

        if (char === '\r' || char === '\n') {
          stdin.off('data', read).setRawMode(false).pause()
          stdout.write('\n')

          return resolve(value)
        }

        value = char === '\u007f' ? value.slice(0, -1) : value + char
      }
    }

    stdout.write(question)
    stdin.setRawMode(true).setEncoding('utf8')
    stdin.resume().on('data', read)
  })

const piped = async () => {
  let input = ''

  for await (const chunk of stdin) input += chunk

  return input.replace(/\r?\n$/, '')
}

const password = stdin.isTTY ? await ask('New password: ') : await piped()

if (stdin.isTTY && password !== (await ask('Again: '))) {
  console.error('The two passwords differ.')
  process.exit(1)
}

if (password.length < 8) {
  console.error('Use at least 8 characters.')
  process.exit(1)
}

new Password(dataPath('password')).set(openData(), await hashPassword(password))
console.log('Password set. Every session is signed out.')
