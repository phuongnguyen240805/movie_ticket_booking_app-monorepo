class UserController {
    async index(req, res, next) {
        res.send('Hello World!')
    }
}

export default new UserController();