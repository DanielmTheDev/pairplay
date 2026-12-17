import { expect, test } from 'vitest'
import { splitName } from './names'

test('splitName: two lines as even as can be, at a space; one word stays whole', () => {
  expect(splitName('Danielus the Magnificent')).toEqual(['Danielus the', 'Magnificent'])
  expect(splitName('Bartholomew Longbeard II')).toEqual(['Bartholomew', 'Longbeard II'])
  expect(splitName('Ada Lovelace')).toEqual(['Ada', 'Lovelace'])
  expect(splitName('  Merlin  ')).toEqual(['Merlin'])
  expect(splitName('Gandalfthegreyandwhite')).toEqual(['Gandalfthegreyandwhite'])
})
